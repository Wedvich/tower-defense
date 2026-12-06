import { Box3, BufferAttribute, DataTexture, Mesh, ClampToEdgeWrapping, LinearFilter, RedFormat, UnsignedByteType } from 'three';
import { describe, expect, it } from 'vitest';
import { createWorld, selectMap, type GameEvent } from '../sim/index.ts';
import { createIsoCamera } from './camera.ts';
import { groundAtNdc } from './pick.ts';
import {
  bakeFogMask,
  COVER_EDGE,
  COVER_GLSL,
  FOG_FRAGMENT,
  FOG_HIDE,
  fogCover,
  fogFade,
  fogGeometries,
  FogLayer,
  FogReveal,
  maskTexture,
  overlapsRect,
  PRESENCE_FULL,
  PRESENCE_GLSL,
  REVEAL_TICKS,
  splatPresence,
  type FogMask,
  type FogRegion,
  type Presence,
} from './fog.ts';
import { FOG_LOOK } from './models/index.ts';

const SIZE = 10;
const WIDTH = FOG_LOOK.gradientWidth;

/** Two regions side by side: the west one with `clear` 1, the east one locked unless given. */
function twoRegions(eastClear = 0): FogRegion[] {
  return [
    { x: 0, y: 0, size: SIZE, clear: 1 },
    { x: SIZE, y: 0, size: SIZE, clear: eastClear },
  ];
}

function never(): never {
  throw new Error('missing test fixture');
}

describe('fogCover', () => {
  const mask = bakeFogMask(2 * SIZE, SIZE, twoRegions());

  it('bakes one texel per tile corner', () => {
    expect(mask.width).toBe(2 * SIZE + 1);
    expect(mask.height).toBe(SIZE + 1);
    expect(mask.texels).toHaveLength((2 * SIZE + 1) * (SIZE + 1));
  });

  it('fogs locked ground fully, right up to the border', () => {
    for (const x of [SIZE, SIZE + 0.01, SIZE + 0.5, 1.5 * SIZE, 2 * SIZE]) {
      for (const y of [0, 0.3, SIZE / 2, SIZE]) expect(fogCover(mask, x, y)).toBe(1);
    }
  });

  it('fades out across FOG_LOOK.gradientWidth tiles on the unlocked side, and leaves the rest of it clear', () => {
    const fade = [0.25, 0.5, 0.75].map((t) => fogCover(mask, SIZE - t * WIDTH, SIZE / 2));
    expect(fade[0]).toBeLessThan(1);
    expect(fade[1]).toBeCloseTo(0.5, 2);
    expect(fade[2]).toBeGreaterThan(0);
    expect(fade).toEqual([...fade].sort((a, b) => b - a));
    expect(fogCover(mask, SIZE - 0.001, SIZE / 2)).toBeGreaterThan(0.99);
    for (const x of [SIZE - WIDTH, SIZE - WIDTH - 0.01, SIZE - 1.5, SIZE / 2, 0]) {
      for (const y of [0, SIZE / 2, SIZE]) expect(fogCover(mask, x, y)).toBe(0);
    }
  });

  it('fades out off a locked region’s outer corner within FOG_LOOK.gradientWidth', () => {
    const corner = bakeFogMask(2 * SIZE, 2 * SIZE, [
      { x: 0, y: 0, size: SIZE, clear: 1 },
      { x: SIZE, y: 0, size: SIZE, clear: 1 },
      { x: 0, y: SIZE, size: SIZE, clear: 1 },
      { x: SIZE, y: SIZE, size: SIZE, clear: 0 },
    ]);
    // Off an outer corner the ramp is interpolated between corners rather than Euclidean, so it ends a little early.
    const along = [0, 0.1, 0.25, 0.5, 1].map((t) => fogCover(corner, SIZE - (t * WIDTH) / Math.SQRT2, SIZE - (t * WIDTH) / Math.SQRT2));
    expect(along[0]).toBe(1);
    expect(along[1]).toBeGreaterThan(0);
    expect(along).toEqual([...along].sort((a, b) => b - a));
    expect(along[4]).toBe(0);
  });

  it('fogs everything when nothing is unlocked', () => {
    const locked = bakeFogMask(SIZE, SIZE, [{ x: 0, y: 0, size: SIZE, clear: 0 }]);
    for (const [x, y] of [[0, 0], [SIZE / 2, SIZE / 2], [SIZE, SIZE]] as const) expect(fogCover(locked, x, y)).toBe(1);
  });

  it('fades a revealing region and its band together, and ends on the cleared picture, so nothing pops', () => {
    const at = (clear: number): FogMask => bakeFogMask(2 * SIZE, SIZE, twoRegions(clear));
    const middle = (clear: number): number => fogCover(at(clear), 1.5 * SIZE, SIZE / 2);
    expect(middle(0)).toBe(1);
    expect(middle(0.25)).toBeGreaterThan(middle(0.5));
    expect(middle(0.5)).toBeCloseTo(0.5, 1);
    expect(middle(1)).toBe(0);
    const band = (clear: number): number => fogCover(at(clear), SIZE - WIDTH / 4, SIZE / 2);
    expect(band(0.5)).toBeLessThan(band(0));
    // Nearly done and done look the same, to a step of the 8-bit mask: no pop when the fade is dropped.
    const done = bakeFogMask(2 * SIZE, SIZE, [{ x: 0, y: 0, size: 2 * SIZE, clear: 1 }]);
    for (let x = 0; x <= 2 * SIZE; x += 0.25) expect(fogCover(at(0.999), x, SIZE / 2)).toBeCloseTo(fogCover(done, x, SIZE / 2), 1);
    // Ground beyond the band stays clear throughout.
    for (const clear of [0, 0.5, 1]) expect(fogCover(at(clear), SIZE - WIDTH - 0.01, SIZE / 2)).toBe(0);
  });

  it('rebakes into the mask it is given when the size matches', () => {
    const out = bakeFogMask(2 * SIZE, SIZE, twoRegions());
    const again = bakeFogMask(2 * SIZE, SIZE, twoRegions(1), out);
    expect(again.texels).toBe(out.texels);
    expect(fogCover(again, 1.5 * SIZE, SIZE / 2)).toBe(0);
  });
});

/**
 * GL's `LINEAR` filter with `CLAMP_TO_EDGE` on one 8-bit red channel (OpenGL ES 3.0 §3.8.10): texel coordinate
 * `u · size − 0.5`, the four nearest texels clamped to the edge, blended by the fractions.
 */
function sampleLinear(texels: Uint8Array, width: number, height: number, u: number, v: number): number {
  const tu = u * width - 0.5;
  const tv = v * height - 0.5;
  const i0 = Math.floor(tu);
  const j0 = Math.floor(tv);
  const a = tu - i0;
  const b = tv - j0;
  const at = (i: number, j: number): number =>
    (texels[Math.min(Math.max(j, 0), height - 1) * width + Math.min(Math.max(i, 0), width - 1)] ?? 0) / 255;
  return (
    (1 - a) * (1 - b) * at(i0, j0) + a * (1 - b) * at(i0 + 1, j0) + (1 - a) * b * at(i0, j0 + 1) + a * b * at(i0 + 1, j0 + 1)
  );
}

/** GLSL's `smoothstep` (GLSL ES 1.00 §8.3). */
function smoothstep(edge0: number, edge1: number, value: number): number {
  const t = Math.min(Math.max((value - edge0) / (edge1 - edge0), 0), 1);
  return t * t * (3 - 2 * t);
}

describe('fogFade', () => {
  it('shows an enemy fully where clear and nothing from FOG_HIDE on, falling continuously in between', () => {
    expect(fogFade(0)).toBe(1);
    expect(fogFade(FOG_HIDE)).toBe(0);
    expect(fogFade(1)).toBe(0);
    let previous = 1;
    for (let cover = 0; cover <= 1; cover += 1 / 1024) {
      const fade = fogFade(cover);
      expect(fade).toBeLessThanOrEqual(previous);
      // No step bigger than the cover's own: an enemy fades with the fog and never pops.
      expect(previous - fade).toBeLessThanOrEqual(1 / 1024 / FOG_HIDE + 1e-9);
      previous = fade;
    }
  });

  it('follows the fog across a border: nothing on locked ground, all of it past the fade', () => {
    const mask = bakeFogMask(2 * SIZE, SIZE, twoRegions());
    expect(fogFade(fogCover(mask, SIZE + 0.01, SIZE / 2))).toBe(0);
    expect(fogFade(fogCover(mask, SIZE - WIDTH / 2, SIZE / 2))).toBeGreaterThan(0);
    expect(fogFade(fogCover(mask, SIZE - WIDTH / 2, SIZE / 2))).toBeLessThan(1);
    expect(fogFade(fogCover(mask, SIZE - WIDTH, SIZE / 2))).toBe(1);
  });

  it('reads the mask FogLayer draws', () => {
    const layer = new FogLayer();
    expect(layer.cover(SIZE + 1, 1)).toBe(0);
    layer.update(2 * SIZE, SIZE, twoRegions());
    const mask = bakeFogMask(2 * SIZE, SIZE, twoRegions());
    for (const x of [0, SIZE - 0.3, SIZE - 0.1, SIZE + 1]) expect(layer.cover(x, 2)).toBe(fogCover(mask, x, 2));
    layer.dispose();
  });
});

describe('fogCover against the fog shader', () => {
  it('is the shader’s cover: its texture sampled as GL does at the shader’s coordinate, then smoothstep', () => {
    expect(FOG_FRAGMENT).toContain(`float cover = ${COVER_GLSL};`);
    // Assigned once, read only by the one write to the fragment, so nothing between can change what the test holds.
    expect(FOG_FRAGMENT.match(/\bcover\b/g)).toHaveLength(2);
    expect(FOG_FRAGMENT.match(/gl_FragColor/g)).toHaveLength(1);
    expect(FOG_FRAGMENT).toContain('gl_FragColor = vec4(mix(fogColor, markerColor, glow), cover);');
    expect(FOG_FRAGMENT).toContain('vec2 ground = vGround;');
    expect(COVER_GLSL).toBe('smoothstep(coverEdge, 1.0, texture2D(tMask, (ground + 0.5) / maskSize).r)');
    const layer = new FogLayer();
    expect(layer.material.uniforms['coverEdge']?.value).toBe(COVER_EDGE);
    layer.dispose();

    const mask = bakeFogMask(3 * SIZE, 2 * SIZE, [
      { x: 0, y: 0, size: SIZE, clear: 1 },
      { x: SIZE, y: 0, size: SIZE, clear: 0 },
      { x: 2 * SIZE, y: 0, size: SIZE, clear: 0.4 },
      { x: 0, y: SIZE, size: SIZE, clear: 0 },
      { x: SIZE, y: SIZE, size: SIZE, clear: 1 },
      { x: 2 * SIZE, y: SIZE, size: SIZE, clear: 0 },
    ]);
    const texture = maskTexture(mask);
    expect(texture.image.data).toBe(mask.texels);
    expect([texture.image.width, texture.image.height]).toEqual([mask.width, mask.height]);
    expect([texture.format, texture.type]).toEqual([RedFormat, UnsignedByteType]);
    expect([texture.magFilter, texture.minFilter]).toEqual([LinearFilter, LinearFilter]);
    expect([texture.wrapS, texture.wrapT]).toEqual([ClampToEdgeWrapping, ClampToEdgeWrapping]);
    expect(texture.flipY).toBe(false);
    expect(texture.unpackAlignment).toBe(1);

    for (let y = -1.3; y <= 2 * SIZE + 1; y += 0.37) {
      for (let x = -1.1; x <= 3 * SIZE + 1; x += 0.41) {
        const u = (x + 0.5) / mask.width;
        const v = (y + 0.5) / mask.height;
        const shader = smoothstep(COVER_EDGE, 1, sampleLinear(mask.texels, mask.width, mask.height, u, v));
        expect(fogCover(mask, x, y)).toBeCloseTo(shader, 9);
      }
    }
  });
});

describe('the glow where hidden enemies walk', () => {
  const blank = (): Presence => ({ width: SIZE, height: SIZE, texels: new Uint8Array(SIZE * SIZE) });
  /** The shader's presence at sim ground point `(x, y)`: `PRESENCE_GLSL` through GL's bilinear filter. */
  const sampled = (presence: Presence, x: number, y: number): number =>
    sampleLinear(presence.texels, presence.width, presence.height, x / presence.width, y / presence.height);

  it('splats each enemy bilinearly over the 4 texels round it, weight 1 in all', () => {
    const presence = blank();
    expect(splatPresence(presence, 3.5, 4.5)).toBe(true);
    expect(presence.texels[4 * SIZE + 3]).toBe(255);
    expect(presence.texels.reduce((sum, value) => sum + value, 0)).toBe(255);

    const between = blank();
    splatPresence(between, 3.75, 4.25);
    const written = [...between.texels.entries()].filter(([, value]) => value > 0);
    expect(written.map(([index]) => index)).toEqual([3 * SIZE + 3, 3 * SIZE + 4, 4 * SIZE + 3, 4 * SIZE + 4]);
    expect(written.map(([, value]) => value)).toEqual([48, 16, 143, 48]);
  });

  it('adds up where enemies walk together and saturates, and drops what falls off the map', () => {
    const presence = blank();
    for (let i = 0; i < 3; i++) splatPresence(presence, 2.5, 2.5);
    expect(presence.texels[2 * SIZE + 2]).toBe(255);
    expect(splatPresence(presence, -3, 5)).toBe(false);
    expect(splatPresence(presence, SIZE + 2, 5)).toBe(false);
    expect(presence.texels.reduce((sum, value) => sum + value, 0)).toBe(255);
  });

  it('glows on a walking enemy, at least half-lit and peaking where it is, without a seam between texels', () => {
    expect(FOG_FRAGMENT).toContain(`smoothstep(0.0, ${PRESENCE_FULL.toFixed(1)}, ${PRESENCE_GLSL})`);
    expect(PRESENCE_GLSL).toBe('texture2D(tPresence, ground / presenceSize).r');
    let previous: number | undefined;
    for (let x = 2; x <= 7; x += 0.05) {
      const y = 3.2 + x / 10;
      const presence = blank();
      splatPresence(presence, x, y);
      const here = sampled(presence, x, y);
      expect(smoothstep(0, PRESENCE_FULL, here)).toBeGreaterThanOrEqual(0.5);
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        expect(sampled(presence, x + dx, y + dy)).toBeLessThan(here);
      }
      if (previous !== undefined) expect(Math.abs(here - previous)).toBeLessThan(0.1);
      previous = here;
    }
  });

  it('lifts the fog towards FOG_LOOK.marker at its strength, from one presence texel per tile', () => {
    const layer = new FogLayer();
    const uniforms = layer.material.uniforms;
    expect(uniforms['markerColor']?.value.getHex()).toBe(FOG_LOOK.marker.color);
    expect(uniforms['markerStrength']?.value).toBe(FOG_LOOK.marker.strength);
    layer.update(2 * SIZE, SIZE, twoRegions());
    expect([layer.presenceTexels.width, layer.presenceTexels.height]).toEqual([2 * SIZE, SIZE]);
    expect(uniforms['presenceSize']?.value.toArray()).toEqual([2 * SIZE, SIZE]);
    expect(uniforms['tPresence']?.value.image.data).toBe(layer.presenceTexels.texels);
    layer.dispose();
  });

  it('clears and re-uploads the presence each frame enemies hide, and costs nothing when none does', () => {
    const layer = new FogLayer();
    layer.update(2 * SIZE, SIZE, twoRegions());
    const texture = (): unknown => layer.material.uniforms['tPresence']?.value;
    const version = (): number => {
      const value = texture();
      return value instanceof DataTexture ? value.version : -1;
    };
    const frame = (hidden: readonly (readonly [number, number])[]): number => {
      const before = version();
      layer.beginPresence();
      for (const [x, y] of hidden) layer.hidden(x, y);
      layer.endPresence();
      return version() - before;
    };
    const total = (): number => layer.presenceTexels.texels.reduce((sum, value) => sum + value, 0);

    expect(frame([])).toBe(0);
    expect(frame([[SIZE + 2.5, 3.5]])).toBe(1);
    expect(total()).toBe(255);
    expect(frame([[SIZE + 4.5, 3.5]])).toBe(1);
    expect([total(), layer.presenceTexels.texels[3 * 2 * SIZE + SIZE + 4]]).toEqual([255, 255]);
    // The last one gone: cleared once, then nothing more to send.
    expect(frame([])).toBe(1);
    expect(total()).toBe(0);
    expect(frame([])).toBe(0);
    layer.dispose();
  });
});

describe('FogReveal', () => {
  const regions = [
    { x: 0, y: 0, size: SIZE, unlocked: true },
    { x: SIZE, y: 0, size: SIZE, unlocked: true },
    { x: 2 * SIZE, y: 0, size: SIZE, unlocked: false },
  ];
  const unlocked = (region: number, tick: number): GameEvent => ({ type: 'regionUnlocked', region, tick });
  const clears = (reveal: FogReveal, ticks: number): number[] => reveal.regions(regions, ticks).map((r) => r.clear);

  it('shows every region as the sim has it on a new world', () => {
    const reveal = new FogReveal();
    expect(reveal.changed(0)).toBe(true);
    expect(clears(reveal, 0)).toEqual([1, 1, 0]);
    expect(reveal.changed(1)).toBe(false);
  });

  it('fades an unlocked region in over REVEAL_TICKS of game time, then stops re-baking', () => {
    const reveal = new FogReveal();
    clears(reveal, 100);
    reveal.handle([unlocked(1, 100)]);
    expect(reveal.changed(100)).toBe(true);
    expect(clears(reveal, 100)).toEqual([1, 0, 0]);
    expect(clears(reveal, 100 + REVEAL_TICKS / 4)).toEqual([1, 0.25, 0]);
    expect(clears(reveal, 100 + REVEAL_TICKS)).toEqual([1, 1, 0]);
    expect(reveal.changed(101 + REVEAL_TICKS)).toBe(false);
  });

  it('holds the fade while game time stands still, as when paused', () => {
    const reveal = new FogReveal();
    reveal.handle([unlocked(1, 10)]);
    expect(clears(reveal, 10 + REVEAL_TICKS / 2)).toEqual([1, 0.5, 0]);
    expect(reveal.changed(10 + REVEAL_TICKS / 2)).toBe(false);
    expect(reveal.changed(11 + REVEAL_TICKS / 2)).toBe(true);
  });

  it('drops a running fade on a new world', () => {
    const reveal = new FogReveal();
    reveal.handle([unlocked(1, 10)]);
    reveal.reset();
    expect(clears(reveal, 10)).toEqual([1, 1, 0]);
  });
});

describe('fog geometry', () => {
  /** Ground area under a mesh's triangles. */
  const area = (positions: ArrayLike<number>): number => {
    let total = 0;
    for (let i = 0; i < positions.length; i += 9) {
      const [ax = 0, az = 0, bx = 0, bz = 0, cx = 0, cz = 0] = [0, 2, 3, 5, 6, 8].map((k) => positions[i + k] ?? 0);
      total += Math.abs((bx - ax) * (cz - az) - (cx - ax) * (bz - az)) / 2;
    }
    return total;
  };

  it('lies flat on the ground over each fogged region and the clear tiles its fade reaches, each point once', () => {
    // A clear region in the middle of a 3×3 map, with fogged regions all round it.
    const regions: FogRegion[] = [];
    for (let y = 0; y < 3; y++) {
      for (let x = 0; x < 3; x++) regions.push({ x: x * SIZE, y: y * SIZE, size: SIZE, clear: x === 1 && y === 1 ? 1 : 0 });
    }
    const geometries = fogGeometries(3 * SIZE, 3 * SIZE, regions);
    expect([...geometries.keys()]).toEqual([0, 1, 2, 3, 5, 6, 7, 8]);
    // The clear region's tiles a fade reaches: its outer ring, `ceil(WIDTH)` tiles deep.
    const reach = Math.ceil(WIDTH);
    const ring = SIZE * SIZE - (SIZE - 2 * reach) ** 2;
    let total = 0;
    for (const geometry of geometries.values()) {
      const positions = geometry.getAttribute('position');
      for (let i = 0; i < positions.count; i++) expect(positions.getY(i)).toBe(0);
      expect(geometry.boundingSphere).not.toBeNull();
      total += area(positions.array);
    }
    // No overlap: the areas add up to exactly the eight fogged regions and the ring.
    expect(total).toBe(8 * SIZE * SIZE + ring);
    // The north region's mesh takes the ring's north side, all but the corner tile, which the north-west one reached first.
    const north = geometries.get(1)?.getAttribute('position') ?? never();
    const box = new Box3().setFromBufferAttribute(north instanceof BufferAttribute ? north : never());
    expect(box.min.toArray()).toEqual([SIZE, 0, 0]);
    expect(box.max.toArray()).toEqual([2 * SIZE, 0, SIZE + reach]);
  });

  it('has nothing for a map with every region clear', () => {
    expect(fogGeometries(2 * SIZE, SIZE, twoRegions(1)).size).toBe(0);
  });

  it('is one mesh per fogged region, drawn only when the view shows its ground, so with no fog in view none is drawn', () => {
    const map = selectMap(createWorld({ seed: 1 }));
    const layer = new FogLayer();
    layer.update(map.width, map.height, map.regions.map((region, index) => ({ ...region, clear: index === map.start ? 1 : 0 })));
    const meshes = layer.object.children;
    expect(meshes).toHaveLength(map.regions.length - 1);
    const start = map.regions[map.start] ?? never();
    const iso = createIsoCamera();
    iso.fit(start.core.size);
    const centre = { x: start.x + start.size / 2, y: start.y + start.size / 2 };
    const drawn = (zoom: number, center = centre): number => {
      iso.apply({ center, zoom }, 1280, 800);
      layer.cull(iso.camera);
      return meshes.filter((mesh) => mesh.visible).length;
    };
    // Zoomed in on the start region (the UI's closest zoom is 2): no fog in view, so no fog draw call.
    expect(drawn(2)).toBe(0);
    // The default view reaches past the borders but not to the far corners; zoomed out shows every fogged region.
    expect(drawn(1)).toBeGreaterThanOrEqual(4);
    expect(drawn(1)).toBeLessThan(map.regions.length - 1);
    expect(drawn(0.5)).toBe(map.regions.length - 1);
    // Off to one side, only what is in view.
    expect(drawn(2, { x: start.x + start.size + 5, y: centre.y })).toBe(1);
    // Every region clear: no mesh at all.
    layer.update(map.width, map.height, map.regions.map((region) => ({ ...region, clear: 1 })));
    expect(layer.object.children).toHaveLength(0);
    layer.dispose();
  });

  it('shows exactly the meshes whose ground the view samples, for any centre and zoom (brute force)', () => {
    const map = selectMap(createWorld({ seed: 1 }));
    const layer = new FogLayer();
    layer.update(map.width, map.height, map.regions.map((region, index) => ({ ...region, clear: index === map.start ? 1 : 0 })));
    const iso = createIsoCamera();
    iso.fit(map.regions[map.start]?.core.size ?? never());
    // Fixed seed: the same views every run.
    let seed = 457;
    const random = (): number => {
      seed = (seed * 1_103_515_245 + 12_345) % 2 ** 31;
      return seed / 2 ** 31;
    };
    const GRID = 96;
    let shown = 0;
    let hidden = 0;
    for (let view = 0; view < 24; view++) {
      const center = { x: random() * map.width, y: random() * map.height };
      iso.apply({ center, zoom: 0.4 + random() * 1.8 }, 1280, 800);
      layer.cull(iso.camera);
      const ground: { x: number; y: number }[] = [];
      for (let i = 0; i <= GRID; i++) {
        for (let j = 0; j <= GRID; j++) ground.push(groundAtNdc(iso.camera, (2 * i) / GRID - 1, (2 * j) / GRID - 1) ?? never());
      }
      for (const mesh of layer.object.children) {
        if (!(mesh instanceof Mesh)) continue;
        const box = mesh.geometry.boundingBox ?? never();
        const seen = ground.some(({ x, y }) => x >= box.min.x && x <= box.max.x && y >= box.min.z && y <= box.max.z);
        expect(mesh.visible, `${mesh.name} at ${JSON.stringify(center)}`).toBe(seen);
        if (seen) shown++;
        else hidden++;
      }
    }
    // The views both show and cull meshes, so neither half of "exactly" goes untested.
    expect(shown).toBeGreaterThan(10);
    expect(hidden).toBeGreaterThan(10);
    layer.dispose();
  });

  it('tells which ground rectangles a view’s ground outline meets, touching not counted', () => {
    // A diamond, as the iso view's outline is on the ground.
    const diamond = [{ x: 5, y: 0 }, { x: 10, y: 5 }, { x: 5, y: 10 }, { x: 0, y: 5 }];
    expect(overlapsRect(diamond, { x: 4, y: 4 }, { x: 6, y: 6 })).toBe(true);
    expect(overlapsRect(diamond, { x: -5, y: -5 }, { x: 20, y: 20 })).toBe(true);
    // Inside the diamond's bounding box but past its edge: only an edge normal separates them.
    expect(overlapsRect(diamond, { x: 8, y: 8 }, { x: 10, y: 10 })).toBe(false);
    expect(overlapsRect(diamond, { x: 10, y: 0 }, { x: 12, y: 10 })).toBe(false);
    expect(overlapsRect([null, ...diamond.slice(1)], { x: 50, y: 50 }, { x: 60, y: 60 })).toBe(true);
  });
});

import {
  BoxGeometry,
  Color,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PlaneGeometry,
  ShaderMaterial,
  Vector3,
  type Material,
  type Object3D,
} from 'three';
import { describe, expect, it, vi } from 'vitest';
import { FADE_COLOR_NAME } from './fade.ts';
import { STATUS_TINT, createModel, setLook, setSpawnFade, setStatusTint, type Look, type StatusTint } from './index.ts';
import { StrokeMaterial } from './indicators.ts';
import { OUTLINE_FLOOR } from './looks.ts';
import { PartsMaterial } from './merge.ts';
import { MATERIALS, PALETTE } from './palette.ts';

const LOOKS: readonly Look[] = ['none', 'hover', 'selected', 'ghost', 'blocked', 'upgrade'];

/** The model's own parts, not outline hulls. */
function parts(object: Object3D): Mesh[] {
  const found: Mesh[] = [];
  object.traverse((child) => {
    if (child instanceof Mesh && child.name !== 'look.outline') found.push(child);
  });
  return found;
}

function hullsOf(object: Object3D): Mesh[] {
  const found: Mesh[] = [];
  object.traverse((child) => {
    if (child instanceof Mesh && child.name === 'look.outline') found.push(child);
  });
  return found;
}

function snapshot(object: Object3D): unknown[] {
  return parts(object).map((mesh) => ({
    material: mesh.material,
    castShadow: mesh.castShadow,
    receiveShadow: mesh.receiveShadow,
    children: [...mesh.children],
  }));
}

function only(material: Material | Material[]): Material {
  if (Array.isArray(material)) throw new Error('expected a single material');
  return material;
}

function colorOf(material: Material): Color {
  if (material instanceof MeshStandardMaterial || material instanceof MeshBasicMaterial) return material.color;
  throw new Error(`no color on ${material.type}`);
}

function paletteState(): unknown[] {
  return Object.values(MATERIALS).map((material) => ({
    ...('color' in material ? { color: material.color.getHex() } : {}),
    ...('emissive' in material ? { emissive: material.emissive.getHex() } : {}),
    opacity: material.opacity,
    transparent: material.transparent,
    depthWrite: material.depthWrite,
    version: material.version,
  }));
}

function standIn(): Mesh<PlaneGeometry, MeshBasicMaterial> {
  // A flat, unlit indicator-like mesh: a 1×1 tile on the ground.
  return new Mesh(new PlaneGeometry(1, 1).rotateX(-Math.PI / 2), new MeshBasicMaterial({ color: 0x88ccff }));
}

interface DrawnVertex {
  /** The vertex colour from the merged geometry: the part's palette colour. */
  readonly source: Color;
  /** What the shader draws before lighting: `PartsMaterial` lerps the vertex colour toward `color` by `colorMix`. */
  readonly color: Color;
}

/** Every vertex's base colour as drawn with `look` applied. */
function drawn(object: Object3D, look: Look): DrawnVertex[] {
  setLook(object, look);
  return parts(object).flatMap((mesh) => {
    const material = only(mesh.material);
    if (!(material instanceof PartsMaterial)) {
      throw new Error(`expected a PartsMaterial on ${mesh.name}, got ${material.type}`);
    }
    const colors = mesh.geometry.getAttribute('color');
    return Array.from({ length: colors.count }, (_, i) => {
      const source = new Color().fromBufferAttribute(colors, i);
      return { source, color: source.clone().lerp(material.color, material.colorMix) };
    });
  });
}

/** The colour `look` gave a part when it had its own material of colour `source`: what merging must keep. */
function oldPartColor(source: Color, look: Look): Color {
  const material = new MeshStandardMaterial();
  material.color.copy(source);
  const mesh = new Mesh(new BoxGeometry(), material);
  setLook(mesh, look);
  return colorOf(only(mesh.material));
}

function expectSameColor(actual: Color, expected: Color): void {
  expect(actual.r).toBeCloseTo(expected.r, 5);
  expect(actual.g).toBeCloseTo(expected.g, 5);
  expect(actual.b).toBeCloseTo(expected.b, 5);
}

describe('setLook', () => {
  it.each(LOOKS.filter((look) => look !== 'none'))("restores the original exactly from '%s'", (look) => {
    const tower = createModel('tower.basic');
    const before = snapshot(tower);

    setLook(tower, look);
    setLook(tower, 'none');

    expect(snapshot(tower)).toEqual(before);
    expect(hullsOf(tower)).toHaveLength(0);
  });

  it('switches straight from one look to another without leftovers', () => {
    const tower = createModel('tower.basic');
    const before = snapshot(tower);

    setLook(tower, 'selected');
    setLook(tower, 'ghost');
    expect(hullsOf(tower)).toHaveLength(0);
    expect(parts(tower).every((mesh) => only(mesh.material).transparent)).toBe(true);

    setLook(tower, 'hover');
    setLook(tower, 'none');
    expect(snapshot(tower)).toEqual(before);
  });

  it('never changes shared palette materials or other towers', () => {
    const paletteBefore = paletteState();
    const other = createModel('tower.basic');
    const otherBefore = snapshot(other);
    const tower = createModel('tower.basic');

    for (const look of LOOKS) setLook(tower, look);
    setLook(tower, 'blocked');

    expect(paletteState()).toEqual(paletteBefore);
    expect(snapshot(other)).toEqual(otherBefore);
    const palette = new Set<Material>(Object.values(MATERIALS));
    expect(parts(tower).some((mesh) => palette.has(only(mesh.material)))).toBe(false);
  });

  it('creates nothing when called again with the same look', () => {
    const tower = createModel('tower.basic');
    for (const look of LOOKS) {
      setLook(tower, look);
      const first = snapshot(tower);
      const hulls = hullsOf(tower);
      setLook(tower, look);
      expect(snapshot(tower)).toEqual(first);
      expect(hullsOf(tower)).toEqual(hulls);
    }
  });

  it('shares cached variants and hulls across towers and repeat uses', () => {
    const a = createModel('tower.basic');
    const b = createModel('tower.basic');

    setLook(a, 'hover');
    setLook(b, 'hover');
    expect(parts(a).map((mesh) => mesh.material)).toEqual(parts(b).map((mesh) => mesh.material));
    const [partsA, partsB] = [parts(a), parts(b)];
    for (let i = 0; i < partsA.length; i++) expect(partsA[i]?.material).toBe(partsB[i]?.material);

    setLook(a, 'selected');
    setLook(b, 'selected');
    const hullsA = hullsOf(a);
    const hullsB = hullsOf(b);
    for (let i = 0; i < hullsB.length; i++) expect(hullsB[i]?.geometry).toBe(hullsA[i]?.geometry);
    // Hulls share the part's position buffer instead of copying it.
    for (const hull of hullsA) {
      const part = hull.parent;
      expect(part).toBeInstanceOf(Mesh);
      if (part instanceof Mesh) expect(hull.geometry.getAttribute('position')).toBe(part.geometry.getAttribute('position'));
    }

    setLook(a, 'none');
    setLook(a, 'selected');
    const reused = hullsOf(a);
    for (let i = 0; i < reused.length; i++) expect(reused[i]).toBe(hullsA[i]);
  });

  describe('hover', () => {
    it('lifts lit parts with emissive light and unlit parts toward white', () => {
      const tower = createModel('tower.basic');
      setLook(tower, 'hover');
      for (const mesh of parts(tower)) {
        const material = only(mesh.material);
        if (material instanceof MeshStandardMaterial) expect(material.emissive.getHex()).not.toBe(0);
        if (material instanceof MeshBasicMaterial) {
          expect(material.color.getHSL({ h: 0, s: 0, l: 0 }).l).toBeGreaterThan(
            MATERIALS.energy.color.getHSL({ h: 0, s: 0, l: 0 }).l,
          );
        }
      }
    });
  });

  describe('selected', () => {
    it('gives every part, including head and barrel parts, its own outline hull child', () => {
      const tower = createModel('tower.basic');
      setLook(tower, 'selected');

      const head = tower.getObjectByName('head');
      const barrel = tower.getObjectByName('barrel');
      for (const mesh of parts(tower)) {
        expect(mesh.children.filter((child) => child.name === 'look.outline')).toHaveLength(1);
      }
      expect(barrel?.children.every((part) => hullsOf(part).length === 1)).toBe(true);
      expect(hullsOf(head ?? tower).length).toBeGreaterThan(barrel?.children.length ?? 0);
      expect(hullsOf(tower).every((hull) => !hull.castShadow)).toBe(true);
      // Models are untouched apart from the hulls.
      expect(parts(tower).some((mesh) => only(mesh.material).name.includes('#'))).toBe(false);
    });

    it('lifts the outline above the ground but keeps depth-testing against nearer models', () => {
      const grunt = createModel('enemy.grunt');
      setLook(grunt, 'selected');
      const [hull] = hullsOf(grunt);
      if (hull === undefined) throw new Error('no hull');
      const material = only(hull.material);
      if (!(material instanceof ShaderMaterial)) throw new Error(`expected a ShaderMaterial, got ${material.type}`);

      expect(material.uniforms.floorHeight?.value).toBe(OUTLINE_FLOOR);
      expect(OUTLINE_FLOOR).toBeGreaterThan(0);
      expect(material.vertexShader).toContain('floorHeight');
      // Depth stays on and the hull draws in the normal order, so a nearer model still covers it.
      expect(material.depthTest).toBe(true);
      expect(material.depthWrite).toBe(true);
      expect(hull.renderOrder).toBe(0);
      expect(material.stencilWrite).toBe(false);
    });

    it("pushes every copy of a split corner the same way, so the hull doesn't crack", () => {
      const box = new Mesh(new BoxGeometry(1, 1, 1), new MeshStandardMaterial());
      setLook(box, 'selected');
      const [hull] = hullsOf(box);
      if (hull === undefined) throw new Error('no hull');

      const position = hull.geometry.getAttribute('position');
      const smooth = hull.geometry.getAttribute('smoothNormal');
      const byCorner = new Map<string, Vector3[]>();
      for (let i = 0; i < position.count; i++) {
        const key = [position.getX(i), position.getY(i), position.getZ(i)].join(',');
        byCorner.set(key, [...(byCorner.get(key) ?? []), new Vector3(smooth.getX(i), smooth.getY(i), smooth.getZ(i))]);
      }
      expect(byCorner.size).toBe(8);
      for (const [key, normals] of byCorner) {
        const corner = new Vector3(...key.split(',').map(Number)).normalize();
        for (const n of normals) {
          expect(n.x).toBeCloseTo(corner.x, 6);
          expect(n.y).toBeCloseTo(corner.y, 6);
          expect(n.z).toBeCloseTo(corner.z, 6);
        }
      }
    });
  });

  describe('ghost and blocked', () => {
    it.each(['ghost', 'blocked'] as const)("'%s' is translucent, writes no depth and casts no shadows", (look) => {
      const tower = createModel('tower.basic');
      setLook(tower, look);
      for (const mesh of parts(tower)) {
        const material = only(mesh.material);
        expect(material.transparent).toBe(true);
        expect(material.opacity).toBeLessThan(1);
        expect(material.depthWrite).toBe(false);
        expect(mesh.castShadow).toBe(false);
        expect(mesh.receiveShadow).toBe(false);
      }
    });

    it('tints blocked red', () => {
      const ghost = createModel('tower.basic');
      const blocked = createModel('tower.basic');
      setLook(ghost, 'ghost');
      setLook(blocked, 'blocked');
      const [blockedParts, ghostParts] = [parts(blocked), parts(ghost)];
      for (let i = 0; i < blockedParts.length; i++) {
        const mesh = blockedParts[i];
        const pale = ghostParts[i];
        if (mesh === undefined || pale === undefined) throw new Error('parts differ');
        const red = colorOf(only(mesh.material));
        const ghostColor = colorOf(only(pale.material));
        expect(red.r).toBeGreaterThan(red.g);
        expect(red.r).toBeGreaterThan(red.b);
        expect(red.r - red.g).toBeGreaterThan(ghostColor.r - ghostColor.g);
      }
    });

    it('tints merged parts as drawn: red dominates blocked, and each vertex matches its old per-part material', () => {
      const ghost = drawn(createModel('tower.basic'), 'ghost');
      const blocked = drawn(createModel('tower.basic'), 'blocked');
      expect(blocked).toHaveLength(ghost.length);
      expect(blocked.length).toBeGreaterThan(0);

      for (let i = 0; i < blocked.length; i++) {
        const vertex = blocked[i];
        const pale = ghost[i];
        if (vertex === undefined || pale === undefined) throw new Error('vertices differ');
        const { source, color: red } = vertex;
        expect(red.r).toBeGreaterThan(red.g);
        expect(red.r).toBeGreaterThan(red.b);
        expect(red.r - red.g).toBeGreaterThan(pale.color.r - pale.color.g);
        expectSameColor(red, oldPartColor(source, 'blocked'));
        expectSameColor(pale.color, oldPartColor(source, 'ghost'));
      }
    });
  });

  describe('on a flat indicator', () => {
    it.each(LOOKS.filter((look) => look !== 'none'))("applies '%s' and restores it", (look) => {
      const indicator = standIn();
      const material = indicator.material;
      const color = material.color.getHex();

      setLook(indicator, look);
      if (look === 'ghost' || look === 'blocked') expect(only(indicator.material).transparent).toBe(true);
      if (look === 'hover' || look === 'upgrade') expect(colorOf(only(indicator.material)).getHex()).not.toBe(color);
      setLook(indicator, 'none');

      expect(indicator.material).toBe(material);
      expect(material.color.getHex()).toBe(color);
      expect(indicator.children).toHaveLength(0);
    });
  });

  describe('upgrade', () => {
    function strokeOf(object: Object3D): StrokeMaterial {
      const [mesh, ...rest] = parts(object);
      expect(rest).toHaveLength(0);
      const material = mesh === undefined ? undefined : only(mesh.material);
      if (!(material instanceof StrokeMaterial)) throw new Error('expected one StrokeMaterial mesh');
      return material;
    }

    it('draws indicator.range in the upgrade gold, dashed, as strong as the plain ring and still one draw call', () => {
      const plainRing = createModel('indicator.range');
      const preview = createModel('indicator.range');
      const plain = strokeOf(plainRing);

      setLook(preview, 'upgrade');
      const gold = strokeOf(preview);

      expect(gold).not.toBe(plain);
      expect(gold.color.getHex()).toBe(PALETTE.lookUpgrade);
      expect(gold.dashed).toBe(true);
      expect(gold.opacity).toBe(plain.opacity);
      expect(gold.customProgramCacheKey()).not.toBe(plain.customProgramCacheKey());
      expect(plain.dashed).toBe(false);
      expect(plain.color.getHex()).toBe(PALETTE.groundIndicator);
      expect(hullsOf(preview)).toHaveLength(0);
    });

    it('keeps its dashes on a copy, and restores the solid shared ring on none', () => {
      const ring = createModel('indicator.range');
      const plain = strokeOf(ring);

      setLook(ring, 'upgrade');
      const gold = strokeOf(ring);
      const copy = gold.clone();
      expect(copy).toBeInstanceOf(StrokeMaterial);
      expect(copy.dashed).toBe(true);

      setLook(ring, 'none');
      expect(strokeOf(ring)).toBe(plain);
      setLook(ring, 'upgrade');
      expect(strokeOf(ring)).toBe(gold);
    });
  });
});

describe('setStatusTint', () => {
  const corroded = STATUS_TINT.corroded;

  /** The material drawing the brute's colour: its own, or its spawn fade's colour child's while it fades. */
  function colourMaterial(brute: Object3D): PartsMaterial {
    const [body] = parts(brute).filter((mesh) => mesh.name !== FADE_COLOR_NAME);
    const child = body?.children.find((each) => each.name === FADE_COLOR_NAME);
    const material = only((child instanceof Mesh ? child : body)?.material ?? []);
    if (!(material instanceof PartsMaterial)) throw new Error(`expected a PartsMaterial, got ${material.type}`);
    return material;
  }

  function materials(brute: Object3D): unknown[] {
    return parts(brute).map((mesh) => mesh.material);
  }

  /** Checks what the brute draws for its skin, before lighting, against the skin mixed towards `tint`. */
  function expectTinted(brute: Object3D, tint: StatusTint | null): void {
    const vertex = new Color(PALETTE.bruteSkin);
    const material = colourMaterial(brute);
    const expected = tint === null ? vertex : vertex.clone().lerp(new Color(tint.color), tint.amount);
    expectSameColor(vertex.clone().lerp(material.color, material.colorMix), expected);
  }

  function outlined(brute: Object3D): boolean {
    return hullsOf(brute).length > 0;
  }

  function lifted(brute: Object3D): boolean {
    return colourMaterial(brute).emissive.getHex() !== 0;
  }

  it.each(Object.entries(STATUS_TINT))('holds a sickly green for %s', (_, tint) => {
    const hsl = new Color(tint.color).getHSL({ h: 0, s: 0, l: 0 });
    expect(hsl.h * 360).toBeGreaterThan(60);
    expect(hsl.h * 360).toBeLessThan(110);
    expect(tint.amount).toBeGreaterThan(0);
    expect(tint.amount).toBeLessThanOrEqual(1);
  });

  it('mixes each part towards the tint by its amount, and null or amount 0 puts the own materials back', () => {
    const brute = createModel('enemy.brute');
    const before = snapshot(brute);
    setStatusTint(brute, corroded);
    expectTinted(brute, corroded);
    expect(snapshot(brute)).not.toEqual(before);

    setStatusTint(brute, null);
    expect(snapshot(brute)).toEqual(before);
    setStatusTint(brute, corroded);
    setStatusTint(brute, { color: corroded.color, amount: 0 });
    expect(snapshot(brute)).toEqual(before);
  });

  it.each(['hover', 'selected'] as const)('keeps the %s look in either order, and clearing either keeps the other', (look) => {
    const has = look === 'hover' ? lifted : outlined;

    const tintFirst = createModel('enemy.brute');
    setStatusTint(tintFirst, corroded);
    setLook(tintFirst, look);
    const lookFirst = createModel('enemy.brute');
    setLook(lookFirst, look);
    setStatusTint(lookFirst, corroded);

    for (const brute of [tintFirst, lookFirst]) {
      expect(has(brute)).toBe(true);
      expectTinted(brute, corroded);
    }
    expect(materials(tintFirst)).toEqual(materials(lookFirst));

    setLook(tintFirst, 'none');
    expect(has(tintFirst)).toBe(false);
    expectTinted(tintFirst, corroded);
    setStatusTint(lookFirst, null);
    expect(has(lookFirst)).toBe(true);
    expectTinted(lookFirst, null);
  });

  it('lifts a hovered tinted part in its tinted colour', () => {
    const brute = createModel('enemy.brute');
    setStatusTint(brute, corroded);
    setLook(brute, 'hover');
    // The shader scales emissive by the colour drawn, so a grey emissive lifts each part in its own tinted colour.
    const { emissive } = colourMaterial(brute);
    expect(emissive.r).toBeGreaterThan(0);
    expect(emissive.g).toBeCloseTo(emissive.r, 6);
    expect(emissive.b).toBeCloseTo(emissive.r, 6);
  });

  it('keeps the spawn fade in either order, and clearing either keeps the other', () => {
    const tintFirst = createModel('enemy.brute');
    setStatusTint(tintFirst, corroded);
    setSpawnFade(tintFirst, 0.4);
    const fadeFirst = createModel('enemy.brute');
    setSpawnFade(fadeFirst, 0.4);
    setStatusTint(fadeFirst, corroded);

    for (const brute of [tintFirst, fadeFirst]) {
      expect(colourMaterial(brute).opacity).toBeCloseTo(0.4);
      expectTinted(brute, corroded);
    }

    setSpawnFade(tintFirst, 1);
    expect(colourMaterial(tintFirst).opacity).toBe(1);
    expectTinted(tintFirst, corroded);
    setStatusTint(fadeFirst, null);
    expect(colourMaterial(fadeFirst).opacity).toBeCloseTo(0.4);
    expectTinted(fadeFirst, null);
  });

  it('keeps a look and a spawn fade together over it, and unwinds to the plain model', () => {
    const brute = createModel('enemy.brute');
    const plain = snapshot(brute);
    setSpawnFade(brute, 0.5);
    setLook(brute, 'selected');
    setStatusTint(brute, corroded);
    expect(outlined(brute)).toBe(true);
    expect(colourMaterial(brute).opacity).toBeCloseTo(0.5);
    expectTinted(brute, corroded);

    setStatusTint(brute, null);
    setLook(brute, 'none');
    setSpawnFade(brute, 1);
    expect(snapshot(brute)).toEqual(plain);
  });

  it('changes and creates nothing when called again with the same row', () => {
    const brute = createModel('enemy.brute');
    setSpawnFade(brute, 0.5);
    setLook(brute, 'hover');
    setStatusTint(brute, corroded);
    const before = snapshot(brute);
    const clone = vi.spyOn(PartsMaterial.prototype, 'clone');
    setStatusTint(brute, corroded);
    expect(clone).not.toHaveBeenCalled();
    clone.mockRestore();
    expect(snapshot(brute)).toEqual(before);
    expect(colourMaterial(brute).opacity).toBeCloseTo(0.5);
  });

  it('never changes shared palette materials, and shares tinted copies across models with the same row', () => {
    const before = paletteState();
    const a = createModel('enemy.brute');
    const b = createModel('enemy.brute');
    setStatusTint(a, corroded);
    setStatusTint(b, corroded);
    setLook(a, 'hover');
    setStatusTint(a, null);
    expect(paletteState()).toEqual(before);

    setStatusTint(a, corroded);
    setLook(a, 'none');
    expect(materials(a)).toEqual(materials(b));
    expect(parts(a)[0]?.material).toBe(parts(b)[0]?.material);
    const weaker: StatusTint = { color: corroded.color, amount: corroded.amount / 2 };
    setStatusTint(b, weaker);
    expect(parts(a)[0]?.material).not.toBe(parts(b)[0]?.material);
    expectTinted(b, weaker);
  });
});

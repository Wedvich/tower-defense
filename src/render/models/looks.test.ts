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
import { describe, expect, it } from 'vitest';
import { createModel, setLook, type Look } from './index.ts';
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

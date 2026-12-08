import {
  BackSide,
  BoxGeometry,
  DoubleSide,
  FrontSide,
  Mesh,
  MeshBasicMaterial,
  ShaderMaterial,
  type Color,
  type Material,
  type Object3D,
  type Side,
} from 'three';
import { describe, expect, it } from 'vitest';
import { FADE_COLOR_NAME, SPAWN_FADE_SHADOW_FROM } from './fade.ts';
import { setHealthBarFraction } from './healthbar.ts';
import { createModel, setLook, setSpawnFade, type Look } from './index.ts';
import { MATERIALS } from './palette.ts';

const ENEMIES = ['enemy.grunt', 'enemy.brute'] as const;

function meshes(object: Object3D, keep: (mesh: Mesh) => boolean): Mesh[] {
  const found: Mesh[] = [];
  object.traverse((child) => {
    if (child instanceof Mesh && keep(child)) found.push(child);
  });
  return found;
}

const parts = (object: Object3D): Mesh[] =>
  meshes(object, (mesh) => mesh.name !== FADE_COLOR_NAME && mesh.name !== 'look.outline');
const colors = (object: Object3D): Mesh[] => meshes(object, (mesh) => mesh.name === FADE_COLOR_NAME);
const hulls = (object: Object3D): Mesh[] => meshes(object, (mesh) => mesh.name === 'look.outline');

function only(material: Material | Material[]): Material {
  if (Array.isArray(material)) throw new Error('expected a single material');
  return material;
}

function opacityOf(material: Material): number {
  if (material instanceof ShaderMaterial) {
    const value: unknown = material.uniforms.opacity?.value;
    if (typeof value !== 'number') throw new Error('outline has no opacity uniform');
    return value;
  }
  return material.opacity;
}

/** Every material, flag and child of every mesh, to compare an object before and after. */
function snapshot(object: Object3D): unknown[] {
  return meshes(object, () => true).map((mesh) => ({
    name: mesh.name,
    material: mesh.material,
    castShadow: mesh.castShadow,
    receiveShadow: mesh.receiveShadow,
    children: [...mesh.children],
  }));
}

/** Like `snapshot`, but comparable across objects: child counts instead of the children. */
function summary(object: Object3D): unknown[] {
  return meshes(object, () => true).map((mesh) => ({
    name: mesh.name,
    material: mesh.material,
    castShadow: mesh.castShadow,
    receiveShadow: mesh.receiveShadow,
    children: mesh.children.length,
  }));
}

function paletteState(): unknown[] {
  return Object.values(MATERIALS).map((material) => ({
    opacity: material.opacity,
    transparent: material.transparent,
    depthWrite: material.depthWrite,
    color: 'color' in material ? material.color.getHex() : undefined,
  }));
}

describe('setSpawnFade', () => {
  it.each(ENEMIES)('draws %s at the amount: depth prepass on the part, colour on a child', (assetId) => {
    const model = createModel(assetId);
    const [part] = parts(model);
    if (part === undefined) throw new Error('no parts');
    const source = only(part.material);

    setSpawnFade(model, 0.25);

    const prepass = only(part.material);
    expect(prepass.colorWrite).toBe(false);
    expect(prepass.transparent).toBe(true);
    const [color] = colors(model);
    expect(color?.parent).toBe(part);
    expect(color?.geometry).toBe(part.geometry);
    expect(color?.morphTargetInfluences).toBe(part.morphTargetInfluences);
    const faded = only(color?.material ?? []);
    expect(faded).not.toBe(source);
    expect(faded.transparent).toBe(true);
    expect(faded.opacity).toBeCloseTo(0.25);
    expect(faded.constructor).toBe(source.constructor);
  });

  it('hides everything at 0, prepass included, so an invisible enemy hides nothing behind it', () => {
    const model = createModel('enemy.grunt');
    setSpawnFade(model, 0);
    for (const part of parts(model)) expect(only(part.material).visible).toBe(false);
    for (const color of colors(model)) expect(color.visible).toBe(false);

    setSpawnFade(model, 0.1);
    for (const part of parts(model)) expect(only(part.material).visible).toBe(true);
    for (const color of colors(model)) expect(color.visible).toBe(true);
  });

  it('casts a shadow only from half-way in', () => {
    const model = createModel('enemy.brute');
    const [part] = parts(model);
    setSpawnFade(model, 0);
    expect(part?.castShadow).toBe(false);
    setSpawnFade(model, SPAWN_FADE_SHADOW_FROM - 0.01);
    expect(part?.castShadow).toBe(false);
    setSpawnFade(model, SPAWN_FADE_SHADOW_FROM);
    expect(part?.castShadow).toBe(true);
    expect(colors(model).every((color) => !color.castShadow)).toBe(true);
  });

  it.each(ENEMIES)('leaves %s exactly as built at 1, and reuses everything on the next fade', (assetId) => {
    const model = createModel(assetId);
    const before = snapshot(model);
    setSpawnFade(model, 1);
    expect(snapshot(model)).toEqual(before);

    setSpawnFade(model, 0.3);
    const faded = snapshot(model);
    setSpawnFade(model, 1);
    expect(snapshot(model)).toEqual(before);
    setSpawnFade(model, 0.3);
    expect(snapshot(model)).toEqual(faded);
  });

  it('only writes opacity when the amount changes, and nothing when it does not', () => {
    const model = createModel('enemy.grunt');
    setSpawnFade(model, 0.2);
    const faded = snapshot(model);
    const materialsAt02 = parts(model).map((part) => part.material);
    setSpawnFade(model, 0.2);
    expect(snapshot(model)).toEqual(faded);
    setSpawnFade(model, 0.6);
    const [color] = colors(model);
    expect(opacityOf(only(color?.material ?? []))).toBeCloseTo(0.6);
    // Same materials and children; only the shadow flag changed, crossing half-way.
    expect(summary(model).length).toBe(faded.length);
    expect(parts(model).map((part) => part.material)).toEqual(materialsAt02);
  });

  it('gives each object its own faded copy and never touches palette materials', () => {
    const before = paletteState();
    const a = createModel('enemy.grunt');
    const b = createModel('enemy.grunt');
    setSpawnFade(a, 0.2);
    setSpawnFade(b, 0.7);
    expect(only(colors(a)[0]?.material ?? [])).not.toBe(only(colors(b)[0]?.material ?? []));
    setLook(a, 'hover');
    setLook(b, 'selected');
    expect(paletteState()).toEqual(before);
  });

  it('clamps out-of-range amounts and treats NaN as 0', () => {
    const model = createModel('enemy.grunt');
    const before = snapshot(model);
    setSpawnFade(model, 2);
    expect(snapshot(model)).toEqual(before);
    setSpawnFade(model, Number.NaN);
    expect(only(parts(model)[0]?.material ?? []).visible).toBe(false);
    setSpawnFade(model, -1);
    setSpawnFade(model, 5);
    expect(snapshot(model)).toEqual(before);
  });
});

describe('setSpawnFade with setLook', () => {
  const LOOKS: readonly Look[] = ['hover', 'selected', 'ghost'];

  it.each(LOOKS)('combines with %s in either order and leaves nothing faded behind', (look) => {
    const lookFirst = createModel('enemy.grunt');
    setLook(lookFirst, look);
    const looked = snapshot(lookFirst);
    setSpawnFade(lookFirst, 0.4);

    const fadeFirst = createModel('enemy.grunt');
    setSpawnFade(fadeFirst, 0.4);
    setLook(fadeFirst, look);

    for (const model of [lookFirst, fadeFirst]) {
      const [part] = parts(model);
      expect(only(part?.material ?? []).colorWrite).toBe(false);
      const [color] = colors(model);
      const faded = only(color?.material ?? []);
      expect(faded.opacity).toBeCloseTo(look === 'ghost' ? 0.4 * 0.45 : 0.4);
      expect(faded.name).toContain(look === 'selected' ? '#fade' : `#${look}#fade`);
    }

    setSpawnFade(lookFirst, 1);
    expect(snapshot(lookFirst)).toEqual(looked);
    setSpawnFade(fadeFirst, 1);
    const reference = createModel('enemy.grunt');
    setLook(reference, look);
    expect(summary(fadeFirst)).toEqual(summary(reference));
    setLook(fadeFirst, 'none');
    setLook(lookFirst, 'none');
    const fresh = summary(createModel('enemy.grunt'));
    expect(summary(fadeFirst)).toEqual(fresh);
    expect(summary(lookFirst)).toEqual(fresh);
  });

  it('fades the outline with the model, sharing the outline uniforms', () => {
    const model = createModel('enemy.brute');
    setLook(model, 'selected');
    const [hull] = hulls(model);
    if (hull === undefined) throw new Error('no outline');
    const outline = only(hull.material);

    setSpawnFade(model, 0.5);
    const faded = only(hull.material);
    expect(faded).not.toBe(outline);
    expect(faded.transparent).toBe(true);
    expect(opacityOf(faded)).toBeCloseTo(0.5);
    if (!(faded instanceof ShaderMaterial && outline instanceof ShaderMaterial)) throw new Error('not a shader');
    expect(faded.uniforms.viewport).toBe(outline.uniforms.viewport);
    expect(opacityOf(outline)).toBe(1);

    setSpawnFade(model, 1);
    expect(hull.material).toBe(outline);
    setLook(model, 'none');
    expect(hulls(model)).toEqual([]);
  });

  it('keeps the fade when the look changes under it, and drops the old look entirely', () => {
    const model = createModel('enemy.grunt');
    setSpawnFade(model, 0.3);
    setLook(model, 'selected');
    setLook(model, 'none');
    expect(hulls(model)).toEqual([]);
    expect(colors(model)).toHaveLength(1);
    expect(opacityOf(only(colors(model)[0]?.material ?? []))).toBeCloseTo(0.3);
    setSpawnFade(model, 1);
    expect(summary(model)).toEqual(summary(createModel('enemy.grunt')));
  });
});

describe('setSpawnFade on indicator.healthbar', () => {
  function fillOf(bar: Object3D): Mesh {
    const fill = bar.getObjectByName('fill');
    if (!(fill instanceof Mesh)) throw new Error('no fill');
    return fill;
  }

  function fillColor(bar: Object3D): Color {
    const material = only(fillOf(bar).material);
    if (!(material instanceof MeshBasicMaterial)) throw new Error('fill is not basic');
    return material.color;
  }

  function fadedFillColor(bar: Object3D): Color {
    const material = only(colors(fillOf(bar))[0]?.material ?? []);
    if (!(material instanceof MeshBasicMaterial)) throw new Error('faded fill is not basic');
    return material.color;
  }

  it('fades the frame, the fill and the armour, keeping the fill above the frame', () => {
    const bar = createModel('indicator.healthbar');
    setSpawnFade(bar, 0.5);
    expect(colors(bar)).toHaveLength(3);
    const fill = fillOf(bar);
    expect(colors(fill)[0]?.renderOrder).toBe(fill.renderOrder);
    for (const color of colors(bar)) expect(only(color.material).opacity).toBeCloseTo(0.5);
  });

  it('recolours the fill while faded and after', () => {
    const bar = createModel('indicator.healthbar');
    const own = fillColor(bar);
    const full = own.getHex();
    setSpawnFade(bar, 0.5);
    setHealthBarFraction(bar, 0.2, 0.2);
    const low = own.getHex();
    expect(low).not.toBe(full);
    expect(fadedFillColor(bar).getHex()).toBe(low);

    setSpawnFade(bar, 1);
    expect(fillColor(bar)).toBe(own);
    setHealthBarFraction(bar, 1, 1);
    expect(own.getHex()).toBe(full);
    setSpawnFade(bar, 0.5);
    expect(fadedFillColor(bar).getHex()).toBe(full);
  });
});

describe('setSpawnFade prepasses', () => {
  const SIDES = [FrontSide, BackSide, DoubleSide] as const;

  function mesh(side: Side, morph: boolean): Mesh {
    const geometry = new BoxGeometry();
    if (morph) geometry.morphAttributes.position = [geometry.getAttribute('position').clone()];
    return new Mesh(geometry, new MeshBasicMaterial({ side }));
  }

  function prepassOf(part: Mesh): Material {
    setSpawnFade(part, 0.5);
    const prepass = only(part.material);
    expect(prepass.colorWrite).toBe(false);
    return prepass;
  }

  it('gives each side and morph kind its own prepass, on that side', () => {
    const prepasses = SIDES.flatMap((side) => [false, true].map((morph) => prepassOf(mesh(side, morph))));
    expect(new Set(prepasses).size).toBe(SIDES.length * 2);
    expect(prepasses.map((prepass) => prepass.side)).toEqual(SIDES.flatMap((side) => [side, side]));
  });

  it.each(SIDES)('shares one prepass within a kind on side %i', (side) => {
    for (const morph of [false, true]) expect(prepassOf(mesh(side, morph))).toBe(prepassOf(mesh(side, morph)));
  });

  it('never shares a prepass between a walker and its health bar, and shares it across walkers', () => {
    const walkerPrepasses = ENEMIES.flatMap((assetId) => {
      const model = createModel(assetId);
      setSpawnFade(model, 0.5);
      return parts(model).map((part) => only(part.material));
    });
    const bar = createModel('indicator.healthbar');
    setSpawnFade(bar, 0.5);
    const barPrepasses = parts(bar).map((part) => only(part.material));

    expect(barPrepasses.length).toBeGreaterThan(0);
    expect(walkerPrepasses.length).toBeGreaterThan(1);
    expect(new Set(walkerPrepasses).size).toBe(1);
    expect(new Set(barPrepasses).size).toBe(1);
    expect(walkerPrepasses[0]).not.toBe(barPrepasses[0]);
  });

  it('leaves outline hulls on their own faded material, with no prepass or colour child', () => {
    const model = createModel('enemy.grunt');
    setLook(model, 'selected');
    const [hull] = hulls(model);
    if (hull === undefined) throw new Error('no outline');
    expect(hull.geometry.morphAttributes.position).toBeDefined();

    setSpawnFade(model, 0.5);
    const faded = only(hull.material);
    expect(faded.colorWrite).toBe(true);
    expect(faded.name).toContain('#fade');
    expect(opacityOf(faded)).toBeCloseTo(0.5);
    expect(hull.children).toEqual([]);
  });
});

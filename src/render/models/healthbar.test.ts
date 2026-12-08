import { Box3, Color, Matrix4, Mesh, MeshBasicMaterial, Vector3, type Object3D } from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DAMAGE_TEXT_ARMOUR_COLOR } from '../effects/damageText.ts';
import { HEALTH_BAR_DIVIDER, HEALTH_BAR_WIDTH, createHealthBar, setHealthBarArmour, setHealthBarFraction } from './healthbar.ts';
import { armourBarFill, createModel, healthBarFill } from './index.ts';
import { ARMOUR_CORRODED, ARMOUR_STEEL, MATERIALS, PALETTE } from './palette.ts';

function meshes(model: Object3D): Mesh[] {
  const found: Mesh[] = [];
  model.traverse((child) => {
    if (child instanceof Mesh) found.push(child);
  });
  return found;
}

function fillOf(bar: Object3D): { mesh: Mesh; material: MeshBasicMaterial } {
  const mesh = bar.getObjectByName('fill');
  if (!(mesh instanceof Mesh) || !(mesh.material instanceof MeshBasicMaterial)) throw new Error('bar has no fill');
  return { mesh, material: mesh.material };
}

/** The fill's drawn extent along x in bar space, or undefined when it is hidden. */
function fillSpan(bar: Object3D): { left: number; width: number } | undefined {
  const { mesh } = fillOf(bar);
  if (!mesh.visible) return undefined;
  bar.updateMatrixWorld(true);
  const box = new Box3().setFromObject(mesh);
  return { left: box.min.x, width: box.max.x - box.min.x };
}

/** Hue in degrees, from 0 (red) through 60 (yellow) to 120 (green). */
function hue(color: Color): number {
  return color.getHSL({ h: 0, s: 0, l: 0 }).h * 360;
}

/** The fill instance's corners in bar space: its geometry is the model fill's, placed by the written matrix. */
function instancedBox(widthShare: number, healthFraction = widthShare): { box: Box3; color: Color } {
  const out = { matrix: new Matrix4(), color: new Color() };
  healthBarFill(widthShare, healthFraction, out);
  const { mesh } = fillOf(createHealthBar());
  mesh.geometry.computeBoundingBox();
  const box = (mesh.geometry.boundingBox ?? new Box3()).clone().applyMatrix4(out.matrix);
  return { box, color: out.color };
}

describe('indicator.healthbar', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('is registered: a flat bar in the XY plane, centred on its origin, in 2 draw calls without armour', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const bar = createModel('indicator.healthbar');
    const box = new Box3().setFromObject(bar);
    const size = box.getSize(new Vector3());
    const centre = box.getCenter(new Vector3());

    expect(warn).not.toHaveBeenCalled();
    expect(meshes(bar)).toHaveLength(3);
    expect(meshes(bar).filter((mesh) => mesh.visible)).toHaveLength(2);
    expect(meshes(bar).filter((mesh) => mesh.name === 'fill')).toHaveLength(1);
    expect(meshes(bar).filter((mesh) => mesh.name === 'armour' && !mesh.visible)).toHaveLength(1);
    expect(meshes(bar).some((mesh) => mesh.castShadow)).toBe(false);
    expect(size.z).toBeLessThan(0.01);
    expect(size.x).toBeGreaterThan(3 * size.y);
    expect(centre.x).toBeCloseTo(0, 5);
    expect(centre.y).toBeCloseTo(0, 5);
  });

  it('faces +z: the fill is drawn in front of the backing', () => {
    const bar = createHealthBar();
    const { mesh } = fillOf(bar);
    const others = meshes(bar).filter((other) => other !== mesh);
    for (const other of others) expect(mesh.position.z).toBeGreaterThan(other.position.z);
  });

  it.each([
    { fraction: 1, width: 1, color: PALETTE.healthHigh },
    { fraction: 0.5, width: 0.5, color: PALETTE.healthMid },
    { fraction: 0.2, width: 0.2, color: PALETTE.healthLow },
  ])('with equal numbers, as today: at $fraction fills $width of the bar from the left edge', ({ fraction, width, color }) => {
    const bar = createHealthBar();
    setHealthBarFraction(bar, fraction, fraction);

    const span = fillSpan(bar);
    expect(span?.left).toBeCloseTo(-HEALTH_BAR_WIDTH / 2, 6);
    expect(span?.width).toBeCloseTo(width * HEALTH_BAR_WIDTH, 6);
    expect(fillOf(bar).material.color.getHex()).toBe(color);
  });

  it('hides the fill at 0', () => {
    const bar = createHealthBar();
    setHealthBarFraction(bar, 0, 0);
    expect(fillSpan(bar)).toBeUndefined();
  });

  it('starts full and refills after being emptied', () => {
    const bar = createHealthBar();
    expect(fillSpan(bar)?.width).toBeCloseTo(HEALTH_BAR_WIDTH, 6);
    setHealthBarFraction(bar, 0, 0);
    setHealthBarFraction(bar, 1, 1);
    expect(fillSpan(bar)?.width).toBeCloseTo(HEALTH_BAR_WIDTH, 6);
  });

  it('ramps from green through yellow to red as the fraction falls', () => {
    const bar = createHealthBar();
    const hues = [1, 0.85, 0.7, 0.5, 0.4, 0.3, 0.2].map((fraction) => {
      setHealthBarFraction(bar, fraction, fraction);
      return hue(fillOf(bar).material.color);
    });
    for (let i = 1; i < hues.length; i++) expect(hues[i]).toBeLessThanOrEqual(hues[i - 1] ?? Infinity);
    expect(hues[0]).toBeGreaterThan(90);
    expect(hues.at(-1)).toBeLessThan(15);
  });

  it.each([
    { fraction: 1.5, expected: 1 },
    { fraction: Infinity, expected: 1 },
    { fraction: -0.3, expected: 0 },
    { fraction: Number.NaN, expected: 0 },
  ])('clamps $fraction to $expected', ({ fraction, expected }) => {
    const bar = createHealthBar();
    const reference = createHealthBar();
    setHealthBarFraction(bar, fraction, fraction);
    setHealthBarFraction(reference, expected, expected);

    expect(fillSpan(bar)).toEqual(fillSpan(reference));
    expect(fillOf(bar).material.color.getHex()).toBe(fillOf(reference).material.color.getHex());
  });

  it('keeps bars independent: setting one leaves another unchanged', () => {
    const [a, b] = [createHealthBar(), createHealthBar()];
    setHealthBarFraction(a, 0.2, 0.2);

    expect(fillSpan(b)?.width).toBeCloseTo(HEALTH_BAR_WIDTH, 6);
    expect(fillOf(b).material.color.getHex()).toBe(PALETTE.healthHigh);
    expect(fillOf(a).material).not.toBe(fillOf(b).material);
  });

  it('shares geometry between bars', () => {
    const [a, b] = [meshes(createHealthBar()), meshes(createHealthBar())];
    expect(a).toHaveLength(b.length);
    for (let i = 0; i < a.length; i++) expect(a[i]?.geometry).toBe(b[i]?.geometry);
  });

  it('rejects an object that is not a health bar', () => {
    expect(() => setHealthBarFraction(createModel('enemy.grunt'), 0.5, 0.5)).toThrow(/not an indicator.healthbar/);
  });
});

describe('healthBarFill', () => {
  it.each([0, 0.25, 0.5, 1, Number.NaN, -1, 2])('matches setHealthBarFraction at %s', (fraction) => {
    const bar = createHealthBar();
    setHealthBarFraction(bar, fraction, fraction);
    const { box, color } = instancedBox(fraction);

    const span = fillSpan(bar);
    expect(box.min.x).toBeCloseTo(-HEALTH_BAR_WIDTH / 2, 6);
    expect(box.max.x - box.min.x).toBeCloseTo(span?.width ?? 0, 6);
    expect(color.getHex()).toBe(fillOf(bar).material.color.getHex());
  });

  it.each([
    { widthShare: 2 / 3, healthFraction: 1 },
    { widthShare: 0.25, healthFraction: 0.5 },
    { widthShare: 0.6, healthFraction: 0.2 },
    { widthShare: 0, healthFraction: 1 },
    { widthShare: 1, healthFraction: 0 },
  ])('matches setHealthBarFraction for width $widthShare at health $healthFraction', ({ widthShare, healthFraction }) => {
    const bar = createHealthBar();
    setHealthBarFraction(bar, widthShare, healthFraction);
    const { box, color } = instancedBox(widthShare, healthFraction);

    expect(box.max.x - box.min.x).toBeCloseTo(fillSpan(bar)?.width ?? 0, 6);
    expect(color.getHex()).toBe(fillOf(bar).material.color.getHex());
  });

  it("gives a full-health brute's 2/3-wide fill the full-health colour", () => {
    const { box, color } = instancedBox(2 / 3, 1);
    expect(box.min.x).toBeCloseTo(-HEALTH_BAR_WIDTH / 2, 6);
    expect(box.max.x - box.min.x).toBeCloseTo((2 / 3) * HEALTH_BAR_WIDTH, 6);
    expect(color.getHex()).toBe(PALETTE.healthHigh);

    const bar = createHealthBar();
    setHealthBarFraction(bar, 2 / 3, 1);
    expect(fillSpan(bar)?.width).toBeCloseTo((2 / 3) * HEALTH_BAR_WIDTH, 6);
    expect(fillOf(bar).material.color.getHex()).toBe(PALETTE.healthHigh);
  });

  it('takes the width from widthShare alone and the colour from healthFraction alone', () => {
    const narrow = instancedBox(0.3, 0.9);
    const wide = instancedBox(0.9, 0.9);
    expect(narrow.color.getHex()).toBe(wide.color.getHex());
    expect(instancedBox(0.3, 0.2).box.max.x).toBeCloseTo(narrow.box.max.x, 9);
    expect(instancedBox(0.3, 0.2).color.getHex()).toBe(PALETTE.healthLow);
  });

  it.each([
    { name: 'widthShare NaN', args: [Number.NaN, 1], expected: [0, 1] },
    { name: 'widthShare above 1', args: [1.5, 0.5], expected: [1, 0.5] },
    { name: 'widthShare below 0', args: [-0.3, 0.5], expected: [0, 0.5] },
    { name: 'healthFraction NaN', args: [0.5, Number.NaN], expected: [0.5, 0] },
    { name: 'healthFraction above 1', args: [0.5, Infinity], expected: [0.5, 1] },
    { name: 'healthFraction below 0', args: [0.5, -2], expected: [0.5, 0] },
  ] as const)('clamps each argument on its own: $name', ({ args, expected }) => {
    const got = instancedBox(args[0], args[1]);
    const want = instancedBox(expected[0], expected[1]);
    expect(got.box.max.x).toBeCloseTo(want.box.max.x, 9);
    expect(got.color.getHex()).toBe(want.color.getHex());

    const bar = createHealthBar();
    const reference = createHealthBar();
    setHealthBarFraction(bar, args[0], args[1]);
    setHealthBarFraction(reference, expected[0], expected[1]);
    expect(fillSpan(bar)).toEqual(fillSpan(reference));
    expect(fillOf(bar).material.color.getHex()).toBe(fillOf(reference).material.color.getHex());
  });

  it('has zero width at 0', () => {
    const { box } = instancedBox(0);
    expect(box.max.x - box.min.x).toBe(0);
  });

  it('keeps the model fill\'s height and depth offset over the backing', () => {
    const bar = createHealthBar();
    bar.updateMatrixWorld(true);
    const modelFill = new Box3().setFromObject(fillOf(bar).mesh);
    const { box } = instancedBox(0.5);

    expect(box.min.z).toBeCloseTo(modelFill.min.z, 9);
    expect(box.min.z).toBeGreaterThan(0);
    expect(box.min.y).toBeCloseTo(modelFill.min.y, 9);
    expect(box.max.y).toBeCloseTo(modelFill.max.y, 9);
  });
});

describe('armourBarFill', () => {
  function armourOf(bar: Object3D): { mesh: Mesh; material: MeshBasicMaterial } {
    const mesh = bar.getObjectByName('armour');
    if (!(mesh instanceof Mesh) || !(mesh.material instanceof MeshBasicMaterial)) throw new Error('bar has no armour');
    return { mesh, material: mesh.material };
  }

  /** The armour instance's box in bar space: the model armour's geometry, placed by the written matrix. */
  function instancedArmour(start: number, fraction: number, corroded: boolean): { box: Box3; color: Color } {
    const out = { matrix: new Matrix4(), color: new Color() };
    armourBarFill(start, fraction, corroded, out);
    const { mesh } = armourOf(createHealthBar());
    mesh.geometry.computeBoundingBox();
    return { box: (mesh.geometry.boundingBox ?? new Box3()).clone().applyMatrix4(out.matrix), color: out.color };
  }

  const left = -HEALTH_BAR_WIDTH / 2;

  it.each([
    { name: 'full armour', start: 2 / 3, fraction: 1 / 3 },
    { name: 'half armour', start: 2 / 3, fraction: 1 / 6 },
    { name: 'hurt, full armour', start: 0.25, fraction: 1 / 3 },
  ])('leaves a divider where health ends, and its steel ends at its share of the full width: $name', ({ start, fraction }) => {
    const { box } = instancedArmour(start, fraction, false);
    const health = instancedBox(start).box;
    expect(box.min.x - health.max.x).toBeCloseTo(HEALTH_BAR_DIVIDER, 6);
    expect(box.max.x).toBeCloseTo(left + (start + fraction) * HEALTH_BAR_WIDTH, 6);
  });

  it('keeps the divider thin: a few hundredths of a tile, a small part of a brute\'s armour', () => {
    expect(HEALTH_BAR_DIVIDER).toBeGreaterThan(0);
    expect(HEALTH_BAR_DIVIDER).toBeLessThanOrEqual(0.03);
    expect(HEALTH_BAR_DIVIDER).toBeLessThan(((1 / 3) * HEALTH_BAR_WIDTH) / 5);
  });

  it('never takes more than half of a sliver of armour, so some steel always shows', () => {
    const fraction = (HEALTH_BAR_DIVIDER / HEALTH_BAR_WIDTH) * 0.5;
    const { box } = instancedArmour(0.9, fraction, false);
    expect(box.max.x - box.min.x).toBeCloseTo((fraction * HEALTH_BAR_WIDTH) / 2, 9);
    expect(box.max.x).toBeCloseTo(left + (0.9 + fraction) * HEALTH_BAR_WIDTH, 9);
  });

  it('fills the bar to its right edge at full health and full armour, and is steel grey', () => {
    const { box, color } = instancedArmour(2 / 3, 1 / 3, false);
    expect(box.max.x).toBeCloseTo(-left, 6);
    expect(color.getHex()).toBe(ARMOUR_STEEL);
    expect(DAMAGE_TEXT_ARMOUR_COLOR).toBe(ARMOUR_STEEL);
    expect(MATERIALS.armourPlate.color.getHex()).toBe(ARMOUR_STEEL);
  });

  it('turns acid green while corroded', () => {
    const { color } = instancedArmour(2 / 3, 1 / 6, true);
    expect(color.getHex()).toBe(ARMOUR_CORRODED);
    expect(color.getHex()).not.toBe(PALETTE.healthHigh);
    expect(hue(color)).toBeGreaterThan(60);
    expect(hue(color)).toBeLessThan(110);
  });

  it.each([
    { name: 'no armour', start: 1, fraction: 0 },
    { name: 'NaN', start: 0.5, fraction: Number.NaN },
    { name: 'negative', start: 0.5, fraction: -1 },
  ])('has zero width with $name', ({ start, fraction }) => {
    const { box } = instancedArmour(start, fraction, false);
    expect(box.max.x - box.min.x).toBe(0);
  });

  it('is cut at the right edge and clamps its start to the bar', () => {
    expect(instancedArmour(0.8, 0.5, false).box.max.x).toBeCloseTo(-left, 6);
    const before = instancedArmour(-1, 0.5, false).box;
    expect(before.min.x).toBeCloseTo(left + HEALTH_BAR_DIVIDER, 6);
    expect(before.max.x).toBeCloseTo(left + 0.5 * HEALTH_BAR_WIDTH, 6);
    expect(instancedArmour(Number.NaN, 0.25, false).box.min.x).toBeCloseTo(left + HEALTH_BAR_DIVIDER, 6);
  });

  it("sits level with the fill, in front of the backing, at the fill's height", () => {
    const bar = createHealthBar();
    bar.updateMatrixWorld(true);
    const modelFill = new Box3().setFromObject(fillOf(bar).mesh);
    const { box } = instancedArmour(0.5, 0.5, false);
    expect(box.min.z).toBeCloseTo(modelFill.min.z, 9);
    expect(box.max.z).toBeCloseTo(modelFill.max.z, 9);
    expect(box.min.y).toBeCloseTo(modelFill.min.y, 9);
    expect(box.max.y).toBeCloseTo(modelFill.max.y, 9);
  });

  it('hides behind the track until placed, so an unplaced instance leaves the bar as before', () => {
    const { mesh } = armourOf(createHealthBar());
    mesh.geometry.computeBoundingBox();
    const box = mesh.geometry.boundingBox ?? new Box3();
    expect(box.max.z).toBeGreaterThan(0);
    expect(box.max.z).toBeLessThan(instancedBox(1).box.min.z / 2 + 1e-9);
    expect(box.min.x).toBeGreaterThanOrEqual(left - 1e-6);
    expect(box.max.x).toBeLessThanOrEqual(-left + 1e-6);
  });

  it.each([
    { start: 2 / 3, fraction: 1 / 3, corroded: false },
    { start: 0.4, fraction: 1 / 6, corroded: true },
    { start: 1, fraction: 0, corroded: false },
  ])('matches setHealthBarArmour on the model bar: %o', ({ start, fraction, corroded }) => {
    const bar = createHealthBar();
    setHealthBarArmour(bar, start, fraction, corroded);
    const { mesh, material } = armourOf(bar);
    const { box, color } = instancedArmour(start, fraction, corroded);
    expect(mesh.visible).toBe(fraction > 0);
    expect(material.color.getHex()).toBe(color.getHex());
    if (!mesh.visible) return;
    bar.updateMatrixWorld(true);
    const drawn = new Box3().setFromObject(mesh);
    expect(drawn.min.x).toBeCloseTo(box.min.x, 6);
    expect(drawn.max.x).toBeCloseTo(box.max.x, 6);
    expect(drawn.min.z).toBeCloseTo(box.min.z, 9);
  });

  it('owns its material per bar, so recolouring one bar leaves the others', () => {
    const a = createHealthBar();
    const b = createHealthBar();
    setHealthBarArmour(a, 0.5, 0.5, true);
    setHealthBarArmour(b, 0.5, 0.5, false);
    expect(armourOf(a).material).not.toBe(armourOf(b).material);
    expect(armourOf(a).material.color.getHex()).toBe(ARMOUR_CORRODED);
    expect(armourOf(b).material.color.getHex()).toBe(ARMOUR_STEEL);
  });

  it('draws no divider without armour: the fill runs to the track as before', () => {
    const bar = createHealthBar();
    setHealthBarFraction(bar, 0.6, 0.6);
    setHealthBarArmour(bar, 0.6, 0, false);
    expect(armourOf(bar).mesh.visible).toBe(false);
    expect(meshes(bar).filter((mesh) => mesh.visible)).toHaveLength(2);
    expect(fillSpan(bar)?.width).toBeCloseTo(0.6 * HEALTH_BAR_WIDTH, 6);
  });

  it('starts hidden and rejects an object that is not a health bar', () => {
    expect(armourOf(createHealthBar()).mesh.visible).toBe(false);
    expect(() => setHealthBarArmour(createModel('enemy.grunt'), 0.5, 0.5, false)).toThrow(/not an indicator.healthbar/);
  });
});

describe('enemy.grunt healthBarAnchor', () => {
  it('is an empty node centred above the top of the head', () => {
    const grunt = createModel('enemy.grunt');
    const anchor = grunt.getObjectByName('healthBarAnchor');
    if (anchor === undefined) throw new Error('enemy.grunt has no healthBarAnchor');
    expect(anchor.children).toHaveLength(0);
    expect(anchor).not.toBeInstanceOf(Mesh);

    const top = new Box3().setFromObject(grunt).max.y;
    grunt.updateMatrixWorld(true);
    const position = anchor.getWorldPosition(new Vector3());
    expect(position.x).toBeCloseTo(0, 5);
    expect(position.z).toBeCloseTo(0, 5);
    expect(position.y).toBeGreaterThan(top + 0.1);
    expect(position.y).toBeLessThan(top + 0.4);
  });

  it('leaves room for a centred bar to clear the head', () => {
    const grunt = createModel('enemy.grunt');
    const anchor = grunt.getObjectByName('healthBarAnchor');
    if (anchor === undefined) throw new Error('enemy.grunt has no healthBarAnchor');
    const barHalfHeight = new Box3().setFromObject(createHealthBar()).getSize(new Vector3()).y / 2;
    expect(anchor.position.y - barHalfHeight).toBeGreaterThan(new Box3().setFromObject(grunt).max.y);
  });
});

import { Box3, Color, Matrix4, Mesh, MeshBasicMaterial, Vector3, type Object3D } from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HEALTH_BAR_WIDTH, createHealthBar, setHealthBarFraction } from './healthbar.ts';
import { createModel, healthBarFill } from './index.ts';
import { PALETTE } from './palette.ts';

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

describe('indicator.healthbar', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('is registered: a flat bar in the XY plane, centred on its origin, in 2 draw calls', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const bar = createModel('indicator.healthbar');
    const box = new Box3().setFromObject(bar);
    const size = box.getSize(new Vector3());
    const centre = box.getCenter(new Vector3());

    expect(warn).not.toHaveBeenCalled();
    expect(meshes(bar)).toHaveLength(2);
    expect(meshes(bar).filter((mesh) => mesh.name === 'fill')).toHaveLength(1);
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
  ])('at $fraction fills $width of the bar from the left edge', ({ fraction, width, color }) => {
    const bar = createHealthBar();
    setHealthBarFraction(bar, fraction);

    const span = fillSpan(bar);
    expect(span?.left).toBeCloseTo(-HEALTH_BAR_WIDTH / 2, 6);
    expect(span?.width).toBeCloseTo(width * HEALTH_BAR_WIDTH, 6);
    expect(fillOf(bar).material.color.getHex()).toBe(color);
  });

  it('hides the fill at 0', () => {
    const bar = createHealthBar();
    setHealthBarFraction(bar, 0);
    expect(fillSpan(bar)).toBeUndefined();
  });

  it('starts full and refills after being emptied', () => {
    const bar = createHealthBar();
    expect(fillSpan(bar)?.width).toBeCloseTo(HEALTH_BAR_WIDTH, 6);
    setHealthBarFraction(bar, 0);
    setHealthBarFraction(bar, 1);
    expect(fillSpan(bar)?.width).toBeCloseTo(HEALTH_BAR_WIDTH, 6);
  });

  it('ramps from green through yellow to red as the fraction falls', () => {
    const bar = createHealthBar();
    const hues = [1, 0.85, 0.7, 0.5, 0.4, 0.3, 0.2].map((fraction) => {
      setHealthBarFraction(bar, fraction);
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
    setHealthBarFraction(bar, fraction);
    setHealthBarFraction(reference, expected);

    expect(fillSpan(bar)).toEqual(fillSpan(reference));
    expect(fillOf(bar).material.color.getHex()).toBe(fillOf(reference).material.color.getHex());
  });

  it('keeps bars independent: setting one leaves another unchanged', () => {
    const [a, b] = [createHealthBar(), createHealthBar()];
    setHealthBarFraction(a, 0.2);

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
    expect(() => setHealthBarFraction(createModel('enemy.grunt'), 0.5)).toThrow(/not an indicator.healthbar/);
  });
});

describe('healthBarFill', () => {
  /** The fill instance's corners in bar space: its geometry is the model fill's, placed by the written matrix. */
  function instancedBox(fraction: number): { box: Box3; color: Color } {
    const out = { matrix: new Matrix4(), color: new Color() };
    healthBarFill(fraction, out);
    const { mesh } = fillOf(createHealthBar());
    mesh.geometry.computeBoundingBox();
    const box = (mesh.geometry.boundingBox ?? new Box3()).clone().applyMatrix4(out.matrix);
    return { box, color: out.color };
  }

  it.each([0, 0.25, 0.5, 1, Number.NaN, -1, 2])('matches setHealthBarFraction at %s', (fraction) => {
    const bar = createHealthBar();
    setHealthBarFraction(bar, fraction);
    const { box, color } = instancedBox(fraction);

    const span = fillSpan(bar);
    expect(box.min.x).toBeCloseTo(-HEALTH_BAR_WIDTH / 2, 6);
    expect(box.max.x - box.min.x).toBeCloseTo(span?.width ?? 0, 6);
    expect(color.getHex()).toBe(fillOf(bar).material.color.getHex());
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

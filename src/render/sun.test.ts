import { Vector3, type DirectionalLight } from 'three';
import { describe, expect, it } from 'vitest';
import { createIsoCamera } from './camera.ts';
import { toScene } from './coords.ts';
import { groundAtNdc } from './pick.ts';
import { SHADOW_CASTER_PAD, SHADOW_MAP_SIZE, aimSun, createSun } from './sun.ts';

const WIDTH = 1920;
const HEIGHT = 1080;

/** Aims a fresh sun at a view and places its shadow camera as Three.js does before drawing the shadow map. */
function aimed(center: { x: number; y: number }, zoom: number): { sun: DirectionalLight; corners: Vector3[] } {
  const iso = createIsoCamera();
  iso.fit(16);
  iso.apply({ center, zoom }, WIDTH, HEIGHT);
  const sun = createSun();
  aimSun(sun, iso.camera, center);
  const shadow = sun.shadow.camera;
  shadow.position.copy(sun.position);
  shadow.lookAt(sun.target.position);
  shadow.updateMatrixWorld();
  const corners = ([[-1, -1], [1, -1], [-1, 1], [1, 1]] as const).map(([x, y]) => {
    const ground = groundAtNdc(iso.camera, x, y);
    if (ground === null) throw new Error('screen corner misses the ground');
    return toScene(ground.x, ground.y, 0, new Vector3()).applyMatrix4(shadow.matrixWorldInverse);
  });
  return { sun, corners };
}

describe('aimSun', () => {
  it.each([0.2, 0.3, 0.4, 1, 2])('keeps every visible ground corner inside the shadow box at zoom %s', (zoom) => {
    const { sun, corners } = aimed({ x: 30, y: 30 }, zoom);
    const { near, far, left, right, top, bottom } = sun.shadow.camera;
    for (const { x, y, z } of corners) {
      // Room in front of the ground for casters, so their tops stay past the near plane too.
      expect(-z).toBeGreaterThanOrEqual(near + SHADOW_CASTER_PAD - 1e-9);
      expect(-z).toBeLessThanOrEqual(far);
      expect(x).toBeGreaterThan(left);
      expect(x).toBeLessThan(right);
      expect(y).toBeGreaterThan(bottom);
      expect(y).toBeLessThan(top);
    }
  });

  it('keeps the light direction whatever the zoom', () => {
    const direction = (zoom: number): Vector3 => {
      const { sun } = aimed({ x: 30, y: 30 }, zoom);
      return sun.position.clone().sub(sun.target.position).normalize();
    };
    expect(direction(0.25).angleTo(direction(2))).toBeLessThan(1e-9);
  });

  it('moves the shadow box in whole texels while panning', () => {
    const lightSpace = (center: { x: number; y: number }): { origin: Vector3; texel: number } => {
      const { sun } = aimed(center, 0.3);
      const shadow = sun.shadow.camera;
      const origin = new Vector3().applyMatrix4(shadow.matrixWorldInverse);
      return { origin, texel: (shadow.right - shadow.left) / SHADOW_MAP_SIZE };
    };
    const a = lightSpace({ x: 30, y: 30 });
    const b = lightSpace({ x: 31.37, y: 28.91 });
    expect(b.texel).toBeCloseTo(a.texel, 12);
    const shift = (b.origin.x - a.origin.x) / a.texel;
    expect(Math.abs(shift - Math.round(shift))).toBeLessThan(1e-6);
  });
});

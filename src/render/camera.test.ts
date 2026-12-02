import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { CAMERA_MARGIN, CAMERA_PITCH, createIsoCamera, defaultHalfHeight } from './camera.ts';

describe('createIsoCamera', () => {
  it('looks at the view centre with no roll', () => {
    const iso = createIsoCamera();
    iso.apply({ center: { x: 26, y: 34 }, zoom: 1 }, 800, 600);
    const { camera } = iso;
    const forward = camera.getWorldDirection(new Vector3());
    const toCentre = new Vector3(26, 0, 34).sub(camera.position).normalize();
    expect(forward.angleTo(toCentre)).toBeLessThan(1e-9);
    // Screen right stays level with the ground.
    expect(new Vector3(1, 0, 0).applyQuaternion(camera.quaternion).y).toBeCloseTo(0, 12);
  });

  it('sizes the frustum to the default fit divided by the zoom, wherever it looks', () => {
    const iso = createIsoCamera();
    iso.fit(16);
    iso.apply({ center: { x: 30, y: 30 }, zoom: 1 }, 1600, 900);
    const half = defaultHalfHeight(1600 / 900, 16);
    expect(iso.camera.top).toBeCloseTo(half, 12);
    expect(iso.camera.right).toBeCloseTo((half * 1600) / 900, 12);
    const before = iso.camera.position.clone();

    iso.apply({ center: { x: 52, y: 8 }, zoom: 2 }, 1600, 900);
    expect(iso.camera.top).toBeCloseTo(half / 2, 12);
    const moved = iso.camera.position.clone().sub(before);
    expect([moved.x, moved.y, moved.z].map((v) => Math.round(v * 1e9) / 1e9)).toEqual([22, 0, -22]);
  });
});

describe('defaultHalfHeight', () => {
  // The square's diagonal runs across the screen: 16√2 wide and, seen at the iso pitch, 16√2·sin(pitch) tall.
  const halfDiagonal = 8 * Math.SQRT2;

  it('fits the square with the margin in a wide viewport, limited by its height', () => {
    const aspect = 16 / 9;
    const expected = Math.max(halfDiagonal * Math.sin(CAMERA_PITCH), halfDiagonal / aspect) * (1 + CAMERA_MARGIN);
    expect(defaultHalfHeight(aspect, 16)).toBeCloseTo(expected, 9);
  });

  it('still fits the square across a portrait viewport', () => {
    const aspect = 9 / 16;
    expect(defaultHalfHeight(aspect, 16) * aspect).toBeCloseTo(halfDiagonal * (1 + CAMERA_MARGIN), 9);
  });
});

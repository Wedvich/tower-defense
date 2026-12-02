import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { createIsoCamera } from './camera.ts';

describe('createIsoCamera', () => {
  it('looks at the centre of the framed area with no roll', () => {
    const iso = createIsoCamera(4, 4);
    iso.frame({ x: 20, y: 30, width: 12, height: 8 });
    const { camera } = iso;
    const forward = camera.getWorldDirection(new Vector3());
    const toCentre = new Vector3(26, 0, 34).sub(camera.position).normalize();
    expect(forward.angleTo(toCentre)).toBeLessThan(1e-9);
    // Screen right stays level with the ground.
    expect(new Vector3(1, 0, 0).applyQuaternion(camera.quaternion).y).toBeCloseTo(0, 12);
  });

  it('keeps the frustum when it frames an area of the same size elsewhere, and moves with it', () => {
    const iso = createIsoCamera(16, 16);
    iso.resize(1600, 900);
    const before = { left: iso.camera.left, top: iso.camera.top, position: iso.camera.position.clone() };
    iso.frame({ x: 22, y: 22, width: 16, height: 16 });
    expect(iso.camera.left).toBeCloseTo(before.left, 12);
    expect(iso.camera.top).toBeCloseTo(before.top, 12);
    expect(iso.camera.position.clone().sub(before.position).toArray().map((v) => Math.round(v * 1e9) / 1e9)).toEqual([22, 0, 22]);
  });
});

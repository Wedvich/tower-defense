import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { createIsoCamera } from './camera.ts';

describe('createIsoCamera', () => {
  it('looks at the centre of the map with no roll', () => {
    const { camera } = createIsoCamera(12, 8);
    const forward = camera.getWorldDirection(new Vector3());
    const toCentre = new Vector3(6, 0, 4).sub(camera.position).normalize();
    expect(forward.angleTo(toCentre)).toBeLessThan(1e-9);
    // Screen right stays level with the ground.
    expect(new Vector3(1, 0, 0).applyQuaternion(camera.quaternion).y).toBeCloseTo(0, 12);
  });
});

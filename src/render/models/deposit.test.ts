import { Box3, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { createModel } from './index.ts';

describe('deposit.gold', () => {
  it('is a low outcrop: rooted in the ground and under half a grunt tall', () => {
    const box = new Box3().setFromObject(createModel('deposit.gold'));
    const grunt = new Box3().setFromObject(createModel('enemy.grunt'));

    expect(box.min.y).toBeLessThanOrEqual(0);
    expect(box.min.y).toBeGreaterThan(-0.1);
    expect(box.max.y).toBeGreaterThan(0.1);
    expect(box.max.y).toBeLessThan(grunt.getSize(new Vector3()).y / 2);
  });
});

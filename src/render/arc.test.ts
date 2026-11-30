import { describe, expect, it } from 'vitest';
import { BOLT_ARC_APEX_RATIO, boltHeight, boltPitch } from './arc.ts';
import { HIT_HEIGHT } from './effects/hit.ts';
import { MUZZLE_HEIGHT } from './models/tower.ts';

describe('boltHeight', () => {
  it('starts at the muzzle, ends at the hit height and peaks above both in between', () => {
    const distance = 4;
    expect(boltHeight(0, distance)).toBeCloseTo(MUZZLE_HEIGHT, 9);
    expect(boltHeight(1, distance)).toBeCloseTo(HIT_HEIGHT, 9);

    const samples = Array.from({ length: 101 }, (_, i) => boltHeight(i / 100, distance));
    const peak = Math.max(...samples);
    const peakAt = samples.indexOf(peak) / 100;
    expect(peak).toBeGreaterThan(MUZZLE_HEIGHT);
    expect(peakAt).toBeGreaterThan(0);
    expect(peakAt).toBeLessThan(1);
    // Mid-flight, the arc bulges above the straight line by the apex ratio of the distance.
    expect(boltHeight(0.5, distance) - (MUZZLE_HEIGHT + HIT_HEIGHT) / 2).toBeCloseTo(BOLT_ARC_APEX_RATIO * distance, 9);
  });

  it('holds the end heights outside [0, 1] and flies straight over no distance', () => {
    expect(boltHeight(-0.1, 4)).toBeCloseTo(MUZZLE_HEIGHT, 9);
    expect(boltHeight(1.1, 4)).toBeCloseTo(HIT_HEIGHT, 9);
    expect(boltHeight(0.5, 0)).toBeCloseTo((MUZZLE_HEIGHT + HIT_HEIGHT) / 2, 9);
  });
});

describe('boltPitch', () => {
  it('points nose up while climbing and nose down while falling, matching the height curve', () => {
    const distance = 4;
    expect(boltPitch(0, distance)).toBeGreaterThan(0);
    expect(boltPitch(1, distance)).toBeLessThan(0);

    const h = 1e-6;
    for (const p of [0.1, 0.4, 0.7, 0.95]) {
      const slope = (boltHeight(p + h, distance) - boltHeight(p - h, distance)) / (2 * h * distance);
      expect(boltPitch(p, distance)).toBeCloseTo(Math.atan(slope), 6);
    }
  });

  it('is level over no distance', () => {
    expect(boltPitch(0.5, 0)).toBe(0);
  });
});

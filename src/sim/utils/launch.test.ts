import { describe, expect, it } from 'vitest';
import {
  BARREL_LENGTH,
  BARREL_PITCH_MAX,
  BARREL_PITCH_MIN,
  BARREL_PIVOT_OFFSET,
  BOLT_ARC_APEX_RATIO,
  HIT_HEIGHT,
  MUZZLE_HEIGHT,
} from '../config.ts';
import { launchPitch, stepToward } from './launch.ts';

const DEG = Math.PI / 180;
const TOWER = { x: 2, y: 3 };

describe('launchPitch', () => {
  it("is the launch angle of the standard arc from the pitched barrel's own muzzle tip", () => {
    for (const range of [1, 2, 3.5, 4]) {
      const pitch = launchPitch(TOWER, { x: TOWER.x + range, y: TOWER.y });
      const tipX = TOWER.x + BARREL_PIVOT_OFFSET + BARREL_LENGTH * Math.cos(pitch);
      const tipHeight = MUZZLE_HEIGHT + BARREL_LENGTH * Math.sin(pitch);
      const distance = TOWER.x + range - tipX;
      expect(Math.tan(pitch)).toBeCloseTo((HIT_HEIGHT - tipHeight) / distance + 4 * BOLT_ARC_APEX_RATIO, 5);
    }
  });

  it('points nose up at tower range, flattening as the target gets closer, within the barrel limits', () => {
    const far = launchPitch(TOWER, { x: TOWER.x, y: TOWER.y + 4 });
    const near = launchPitch(TOWER, { x: TOWER.x, y: TOWER.y + 2 });
    expect(far).toBeGreaterThan(15 * DEG);
    expect(far).toBeLessThan(25 * DEG);
    expect(near).toBeLessThan(far);
    expect(launchPitch(TOWER, { x: TOWER.x + 0.3, y: TOWER.y })).toBe(BARREL_PITCH_MIN);
    expect(launchPitch(TOWER, { x: TOWER.x + 100, y: TOWER.y })).toBeLessThanOrEqual(BARREL_PITCH_MAX);
  });
});

describe('stepToward', () => {
  it('moves at most maxStep towards the target either way, and lands exactly on it once within reach', () => {
    expect(stepToward(0, 1, 0.25)).toBe(0.25);
    expect(stepToward(1, 0, 0.25)).toBe(0.75);
    expect(stepToward(0.1, 0.3, 0.25)).toBe(0.3);
    expect(stepToward(0.1, 0.2, 0)).toBe(0.1);
  });
});

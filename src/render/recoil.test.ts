import { describe, expect, it } from 'vitest';
import { BARREL_LENGTH, TICK_RATE } from '../sim/index.ts';
import { RECOIL_DISTANCE, RECOIL_TICKS, recoilOffset } from './recoil.ts';

describe('recoilOffset', () => {
  it('kicks the full distance at the shot and eases back to rest over RECOIL_TICKS', () => {
    expect(RECOIL_DISTANCE).toBeCloseTo(BARREL_LENGTH / 4, 2);
    expect(RECOIL_TICKS).toBe(0.2 * TICK_RATE);

    expect(recoilOffset(0)).toBe(RECOIL_DISTANCE);
    let previous = RECOIL_DISTANCE;
    for (let t = 0.5; t < RECOIL_TICKS; t += 0.5) {
      const offset = recoilOffset(t);
      expect(offset).toBeLessThan(previous);
      expect(offset).toBeGreaterThan(0);
      previous = offset;
    }
    // Eased: most of the way back by halfway, slowing into rest.
    expect(recoilOffset(RECOIL_TICKS / 2)).toBeLessThan(RECOIL_DISTANCE / 2);
    expect(recoilOffset(RECOIL_TICKS)).toBe(0);
    expect(recoilOffset(RECOIL_TICKS * 10)).toBe(0);
  });

  it('is at rest before any shot', () => {
    expect(recoilOffset(Number.POSITIVE_INFINITY)).toBe(0);
    expect(recoilOffset(-1)).toBe(0);
  });
});

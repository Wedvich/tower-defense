import { describe, expect, it } from 'vitest';
import { FOG_LOOK } from './index.ts';

function isColor(value: number): boolean {
  return Number.isInteger(value) && value >= 0 && value <= 0xffffff;
}

describe('FOG_LOOK', () => {
  it('has valid colours, a lift and glow strength between 0 and 1, and a positive gradient width', () => {
    expect(isColor(FOG_LOOK.color)).toBe(true);
    expect(isColor(FOG_LOOK.marker.color)).toBe(true);
    for (const fraction of [FOG_LOOK.silhouetteLift, FOG_LOOK.marker.strength]) {
      expect(fraction).toBeGreaterThan(0);
      expect(fraction).toBeLessThanOrEqual(1);
    }
    expect(FOG_LOOK.gradientWidth).toBeGreaterThan(0);
  });

  it('keeps the glow faint and its colour distinct from the fog', () => {
    expect(FOG_LOOK.marker.strength).toBeLessThan(0.5);
    expect(FOG_LOOK.marker.color).not.toBe(FOG_LOOK.color);
  });
});

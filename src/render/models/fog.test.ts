import { describe, expect, it } from 'vitest';
import { FOG_LOOK } from './index.ts';

function isColor(value: number): boolean {
  return Number.isInteger(value) && value >= 0 && value <= 0xffffff;
}

describe('FOG_LOOK', () => {
  it('has valid colours, a positive dot size and a positive gradient width', () => {
    expect(isColor(FOG_LOOK.color)).toBe(true);
    expect(isColor(FOG_LOOK.marker.color)).toBe(true);
    expect(FOG_LOOK.marker.size).toBeGreaterThan(0);
    expect(FOG_LOOK.gradientWidth).toBeGreaterThan(0);
  });

  it('keeps the dot smaller than a tile, so a column reads as separate dots, and its colour distinct from the fog', () => {
    expect(FOG_LOOK.marker.size).toBeLessThan(1);
    expect(FOG_LOOK.marker.color).not.toBe(FOG_LOOK.color);
  });
});

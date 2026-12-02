import { describe, expect, it } from 'vitest';
import { menuShift } from './build-menu.ts';

describe('menuShift', () => {
  it('leaves a menu that fits where CSS put it', () => {
    // 768px with Build at the end of the bar's first line, as on main before #392.
    expect(menuShift({ left: 629, right: 754 }, 768)).toBe(0);
    expect(menuShift({ left: 12, right: 756 }, 768)).toBe(0);
  });

  it('moves a menu off the left edge right, to the margin', () => {
    // QA on #404: Build wrapped to the left of line two, so its right-aligned menu opened at x = -73.7.
    expect(menuShift({ left: -73.7, right: 68.6 }, 768)).toBeCloseTo(85.7);
    expect(menuShift({ left: 5, right: 130 }, 768)).toBe(7);
  });

  it('moves a menu past the right edge left, to the margin', () => {
    expect(menuShift({ left: 650, right: 775 }, 768)).toBe(-19);
  });

  it('keeps the left edge on screen when the menu is wider than the viewport', () => {
    expect(menuShift({ left: 40, right: 840 }, 768)).toBe(-28);
    expect(menuShift({ left: -10, right: 790 }, 768)).toBe(22);
  });
});

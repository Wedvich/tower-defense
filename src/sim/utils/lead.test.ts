import { describe, expect, it } from 'vitest';
import type { Point } from '../config.ts';
import { interceptOnPath } from './lead.ts';
import { buildPath, samplePath } from './path.ts';

const WALK = 1.5 / 60;
const SHOT = 8 / 60;
/** Today's start lane, in the old 16×13 field's own coordinates: a U opening to the west. */
const U_WAYPOINTS: readonly Point[] = [
  { x: 0, y: 2.5 },
  { x: 12.5, y: 2.5 },
  { x: 12.5, y: 10.5 },
  { x: 0, y: 10.5 },
];
const PATH = buildPath(U_WAYPOINTS);

/** The intercept's defining property: the walker's point after the fewest ticks `k` within `k` shot steps of `from`. */
function expectFirstReachable(from: Point, distance: number, intercept: Point): void {
  let ticks = 1;
  for (; ; ticks++) {
    const { x, y } = samplePath(PATH, distance + WALK * ticks);
    if (Math.hypot(x - from.x, y - from.y) <= SHOT * ticks) {
      expect(intercept.x).toBeCloseTo(x, 12);
      expect(intercept.y).toBeCloseTo(y, 12);
      return;
    }
  }
}

describe('interceptOnPath', () => {
  it('leads a walker on a straight leg to where it will be when the shot arrives', () => {
    // Two tiles south of the top leg, walker straight ahead at (5, 2.5): it takes 16 ticks to get there, at 0.4 tiles on.
    const from = { x: 5, y: 4.5 };
    const intercept = interceptOnPath(PATH, from, 5, WALK, SHOT);
    expect(intercept.x).toBeCloseTo(5.4, 12);
    expect(intercept.y).toBe(2.5);
    expectFirstReachable(from, 5, intercept);
  });

  it('follows the path round a corner, where a straight-line guess would overshoot it', () => {
    // Walker 0.2 tiles before the top-right corner's arc; the shot comes from inside the U, two tiles away.
    const from = { x: 10.5, y: 4.5 };
    const distance = 12;
    const intercept = interceptOnPath(PATH, from, distance, WALK, SHOT);
    // Past the corner, on the east leg: never east of it, as running straight on would put it.
    expect(intercept.x).toBeLessThanOrEqual(12.5 + 1e-12);
    expect(intercept.y).toBeGreaterThan(2.5);
    expectFirstReachable(from, distance, intercept);
  });

  it('aims at the path end for a walker that reaches it first, and at a standing walker where it stands', () => {
    const end = U_WAYPOINTS.at(-1);
    if (end === undefined) throw new Error('no path');
    const { length } = PATH;
    const ending = interceptOnPath(PATH, { x: 3, y: 7.5 }, length - 0.1, WALK, SHOT);
    expect(ending.x).toBeCloseTo(end.x, 12);
    expect(ending.y).toBeCloseTo(end.y, 12);

    const standing = interceptOnPath(PATH, { x: 5, y: 4.5 }, 5, 0, SHOT);
    expect(standing.x).toBeCloseTo(5, 12);
    expect(standing.y).toBe(2.5);
  });

  it('refuses a shot that does not move', () => {
    expect(() => interceptOnPath(PATH, { x: 5, y: 4.5 }, 5, WALK, 0)).toThrow();
  });
});

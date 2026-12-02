import { describe, expect, it } from 'vitest';
import { PATH_CORNER_RADIUS, type Point } from '../config.ts';
import { angleDelta } from './angle.ts';
import { buildPath, pathLength, pathTiles, samplePath } from './path.ts';

const R = PATH_CORNER_RADIUS;
/** Today's start lane, in the old 16×13 field's own coordinates: a U opening to the west. */
const U_WAYPOINTS: readonly Point[] = [
  { x: 0, y: 2.5 },
  { x: 12.5, y: 2.5 },
  { x: 12.5, y: 10.5 },
  { x: 0, y: 10.5 },
];
const U = buildPath(U_WAYPOINTS);
/** Quarter arc of radius R. */
const QUARTER = (Math.PI / 2) * R;
/** Distance along the default U where the first corner's arc begins: R short of (12.5, 2.5). */
const ARC_START = 12.5 - R;

function expectSample(actual: { x: number; y: number; angle: number }, x: number, y: number, angle: number): void {
  expect(actual.x).toBeCloseTo(x, 12);
  expect(actual.y).toBeCloseTo(y, 12);
  expect(angleDelta(angle, actual.angle)).toBeCloseTo(0, 12);
  expect(actual.angle).toBeGreaterThan(-Math.PI);
  expect(actual.angle).toBeLessThanOrEqual(Math.PI);
}

describe('path utilities', () => {
  it('defaults to a 0.25-tile corner radius', () => {
    expect(PATH_CORNER_RADIUS).toBe(0.25);
  });

  it('measures the default U as its legs, less 2r per corner, plus the quarter arcs', () => {
    expect(pathLength(U_WAYPOINTS)).toBeCloseTo(12.5 + 8 + 12.5 - 2 * 2 * R + 2 * QUARTER, 12);
    expect(pathLength(U_WAYPOINTS, 0)).toBe(12.5 + 8 + 12.5);
  });

  it('follows a quarter arc through a 90° corner, tangent to both legs', () => {
    // Clockwise turn from east to south: centre is R south of the arc's start.
    const centre = { x: ARC_START, y: 2.5 + R };
    expectSample(samplePath(U, ARC_START), ARC_START, 2.5, 0);
    expectSample(
      samplePath(U, ARC_START + QUARTER / 2),
      centre.x + R * Math.SQRT1_2,
      centre.y - R * Math.SQRT1_2,
      Math.PI / 4,
    );
    expectSample(samplePath(U, ARC_START + QUARTER), 12.5, 2.5 + R, Math.PI / 2);

    for (let d = ARC_START; d <= ARC_START + QUARTER; d += QUARTER / 16) {
      const { x, y } = samplePath(U, d);
      expect(Math.hypot(x - centre.x, y - centre.y)).toBeCloseTo(R, 12);
    }
  });

  it('samples the straight parts as before and clamps to the ends', () => {
    expect(samplePath(U, -1)).toEqual({ x: 0, y: 2.5, angle: 0 });
    expect(samplePath(U, 5)).toEqual({ x: 5, y: 2.5, angle: 0 });
    // 0.5 past the first waypoint's leg change, measured along the curve: back on the second leg.
    expectSample(samplePath(U, ARC_START + QUARTER + 0.25), 12.5, 3, Math.PI / 2);
    const end = samplePath(U, 1000);
    expectSample(end, 0, 10.5, Math.PI);
    expectSample(samplePath(U, pathLength(U_WAYPOINTS)), 0, 10.5, Math.PI);
  });

  it('is continuous in position and heading, and moves at a constant rate along the whole path', () => {
    const stepSize = 0.001;
    const length = pathLength(U_WAYPOINTS);
    let prev = samplePath(U, 0);
    for (let d = stepSize; d <= length; d += stepSize) {
      const next = samplePath(U, d);
      // Chord of an arc step is a hair under the step: (stepSize/R)² · stepSize / 24 ≈ 7e-10.
      expect(Math.hypot(next.x - prev.x, next.y - prev.y)).toBeCloseTo(stepSize, 8);
      expect(Math.abs(angleDelta(prev.angle, next.angle))).toBeLessThanOrEqual(stepSize / R + 1e-12);
      prev = next;
    }
  });

  it('leaves a straight path unchanged', () => {
    const line = [
      { x: 1, y: 1 },
      { x: 4, y: 5 },
    ];
    expect(pathLength(line)).toBe(5);
    expectSample(samplePath(buildPath(line), 2.5), 2.5, 3, Math.atan2(4, 3));
    // A collinear midpoint is not a corner.
    const collinear = [
      { x: 0, y: 0 },
      { x: 2, y: 0 },
      { x: 5, y: 0 },
    ];
    expect(pathLength(collinear)).toBe(5);
    expect(samplePath(buildPath(collinear), 2)).toEqual({ x: 2, y: 0, angle: 0 });
  });

  it('shrinks the radius where a segment is shorter than 2r', () => {
    // First leg 0.3 long: the arc can use at most half of it, so its radius is 0.15.
    const waypoints = [
      { x: 0, y: 0 },
      { x: 0.3, y: 0 },
      { x: 0.3, y: 2 },
    ];
    const r = 0.15;
    expect(pathLength(waypoints)).toBeCloseTo(0.3 + 2 - 2 * r + (Math.PI / 2) * r, 12);
    expectSample(samplePath(buildPath(waypoints), 0.15), 0.15, 0, 0);
    expectSample(samplePath(buildPath(waypoints), 0.15 + (Math.PI / 2) * r), 0.3, r, Math.PI / 2);
  });

  it('turns anticlockwise the short way, with the centre on the inside', () => {
    // East then north (-y): heading 0 → -π/2.
    const waypoints = [
      { x: 0, y: 2 },
      { x: 1, y: 2 },
      { x: 1, y: 0 },
    ];
    const start = 1 - R;
    expect(pathLength(waypoints)).toBeCloseTo(3 - 2 * R + QUARTER, 12);
    expectSample(samplePath(buildPath(waypoints), start + QUARTER / 2), 1 - R + R * Math.SQRT1_2, 2 - R + R * Math.SQRT1_2, -Math.PI / 4);
    expectSample(samplePath(buildPath(waypoints), start + QUARTER), 1, 2 - R, -Math.PI / 2);
  });

  it('wraps the heading into (-π, π] when a turn passes through ±π', () => {
    // West then north: clockwise in screen space, heading π → 3π/2, reported as -π/2.
    const waypoints = [
      { x: 2, y: 2 },
      { x: 1, y: 2 },
      { x: 1, y: 0 },
    ];
    const start = 1 - R;
    expectSample(samplePath(buildPath(waypoints), start), 1 + R, 2, Math.PI);
    const mid = samplePath(buildPath(waypoints), start + QUARTER / 2);
    expectSample(mid, 1 + R - R * Math.SQRT1_2, 2 - R + R * Math.SQRT1_2, (-3 * Math.PI) / 4);
    expectSample(samplePath(buildPath(waypoints), start + QUARTER), 1, 2 - R, -Math.PI / 2);
  });

  it('skips zero-length segments', () => {
    const waypoints = [
      { x: 0, y: 0 },
      { x: 0, y: 0 },
      { x: 0, y: 4 },
    ];
    expect(samplePath(buildPath(waypoints), 1)).toEqual({ x: 0, y: 1, angle: Math.PI / 2 });
  });

  it('builds the geometry as plain data that samples the same after a JSON round trip', () => {
    const restored: unknown = JSON.parse(JSON.stringify(U));
    expect(restored).toEqual(U);
    expect(U.length).toBe(pathLength(U_WAYPOINTS));
    expect(U.waypoints).toBe(U_WAYPOINTS);
  });

  it('refuses to sample a path with no waypoints', () => {
    expect(() => samplePath(buildPath([]), 0)).toThrow();
  });

  it('lists every tile the default U covers once, in walking order', () => {
    const tiles = pathTiles(U_WAYPOINTS);
    const expected = [
      ...Array.from({ length: 13 }, (_, x) => ({ x, y: 2 })),
      ...Array.from({ length: 8 }, (_, i) => ({ x: 12, y: 3 + i })),
      ...Array.from({ length: 12 }, (_, i) => ({ x: 11 - i, y: 10 })),
    ];
    expect(tiles).toEqual(expected);
  });

  it('keeps the curved walk on path tiles', () => {
    const tiles = new Set(pathTiles(U_WAYPOINTS).map(({ x, y }) => `${x},${y}`));
    const length = pathLength(U_WAYPOINTS);
    for (let d = 0; d < length; d += 0.01) {
      const { x, y } = samplePath(U, d);
      expect(tiles.has(`${Math.floor(x)},${Math.floor(y)}`)).toBe(true);
    }
  });

  it('includes tiles a diagonal segment passes through', () => {
    expect(pathTiles([{ x: 0.5, y: 0.5 }, { x: 2.5, y: 2.5 }])).toEqual([
      { x: 0, y: 0 },
      { x: 1, y: 1 },
      { x: 2, y: 2 },
    ]);
  });
});

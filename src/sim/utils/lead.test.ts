import { describe, expect, it } from 'vitest';
import type { Point } from '../config.ts';
import { addEnemy, grassRegion, useMap } from '../systems/testing.ts';
import { createWorld } from '../world.ts';
import { laneSample } from './lane.ts';
import { interceptOnPath, leadPoint, type PathSampler } from './lead.ts';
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

/** The U as lane 0 of a one-region map, sampled the way `leadPoint` samples a target's lane. */
const U: PathSampler = uLane();

function uLane(): PathSampler {
  const world = createWorld({ seed: 1 });
  useMap(world, { regions: [[grassRegion()]], start: { x: 0, y: 0 }, lanes: [{ waypoints: U_WAYPOINTS }] });
  return (distance) => laneSample(world, 0, distance);
}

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
    const intercept = interceptOnPath(U, from, 5, WALK, SHOT);
    expect(intercept.x).toBeCloseTo(5.4, 12);
    expect(intercept.y).toBe(2.5);
    expectFirstReachable(from, 5, intercept);
  });

  it('follows the path round a corner, where a straight-line guess would overshoot it', () => {
    // Walker 0.2 tiles before the top-right corner's arc; the shot comes from inside the U, two tiles away.
    const from = { x: 10.5, y: 4.5 };
    const distance = 12;
    const intercept = interceptOnPath(U, from, distance, WALK, SHOT);
    // Past the corner, on the east leg: never east of it, as running straight on would put it.
    expect(intercept.x).toBeLessThanOrEqual(12.5 + 1e-12);
    expect(intercept.y).toBeGreaterThan(2.5);
    expectFirstReachable(from, distance, intercept);
  });

  it('aims at the path end for a walker that reaches it first, and at a standing walker where it stands', () => {
    const end = U_WAYPOINTS.at(-1);
    if (end === undefined) throw new Error('no path');
    const { length } = PATH;
    const ending = interceptOnPath(U, { x: 3, y: 7.5 }, length - 0.1, WALK, SHOT);
    expect(ending.x).toBeCloseTo(end.x, 12);
    expect(ending.y).toBeCloseTo(end.y, 12);

    const standing = interceptOnPath(U, { x: 5, y: 4.5 }, 5, 0, SHOT);
    expect(standing.x).toBeCloseTo(5, 12);
    expect(standing.y).toBe(2.5);
  });

  it('returns exactly the point a tick-by-tick walk finds, though it samples far fewer ticks (#533)', () => {
    /** The walk before #533: every tick from 1, the first within reach, else the last. */
    function everyTick(sample: PathSampler, from: Point, distance: number, walkerStep: number, shotStep: number): Point {
      const length = sample(Infinity).distance;
      const at = (ticks: number): Point => {
        const { x, y } = sample(Math.min(length, distance + walkerStep * ticks));
        return { x, y };
      };
      const settled = walkerStep > 0 ? Math.max(0, Math.ceil((length - distance) / walkerStep)) : 0;
      const rest = at(settled);
      const last = Math.max(1, settled, Math.ceil(Math.sqrt((rest.x - from.x) ** 2 + (rest.y - from.y) ** 2) / shotStep));
      for (let ticks = 1; ticks < last; ticks++) {
        const point = at(ticks);
        if (Math.sqrt((point.x - from.x) ** 2 + (point.y - from.y) ** 2) <= shotStep * ticks) return point;
      }
      return at(last);
    }
    let samples = 0;
    const counted: PathSampler = (distance) => {
      samples++;
      return U(distance);
    };
    let walked = 0;
    let calls = 0;
    for (let fx = -2; fx <= 15; fx += 0.75) {
      for (let fy = -1; fy <= 13; fy += 0.75) {
        for (const distance of [0, 3.3, 12.5, 17, 21.9, PATH.length - 0.5, PATH.length]) {
          for (const walk of [0, WALK, 2 / 60, 0.2]) {
            const from = { x: fx, y: fy };
            const before = samples;
            expect(interceptOnPath(counted, from, distance, walk, SHOT)).toEqual(everyTick(U, from, distance, walk, SHOT));
            walked += samples - before;
            calls++;
          }
        }
      }
    }
    // Several per call (length, rest, the hit), against about one per tick of shot flight before.
    expect(walked / calls).toBeLessThan(8);
  });

  it('refuses a shot that does not move', () => {
    expect(() => interceptOnPath(U, { x: 5, y: 4.5 }, 5, WALK, 0)).toThrow();
  });
});

describe('leadPoint', () => {
  it('leads each target along its own lane', () => {
    // Two parallel lanes, 6 tiles apart; the shot comes from 2 tiles south of the southern one.
    const world = createWorld({ seed: 1 });
    const lane = (y: number): { waypoints: Point[] } => ({ waypoints: [{ x: 0, y }, { x: 15, y }] });
    useMap(world, { regions: [[grassRegion()]], start: { x: 0, y: 0 }, lanes: [lane(2.5), lane(8.5)] });
    const north = addEnemy(world, 5, 1.5, 1, 0);
    const south = addEnemy(world, 5, 1.5, 1, 1);
    const from = { x: 5, y: 10.5 };

    const southLead = leadPoint(world, from, south, 8);
    expect(southLead?.x).toBeCloseTo(5.4, 12);
    expect(southLead?.y).toBe(8.5);
    // Same distance along, but on the northern lane: led along that one, never onto the southern lane.
    expect(leadPoint(world, from, north, 8)?.y).toBe(2.5);
  });
});

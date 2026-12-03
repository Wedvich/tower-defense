import { describe, expect, it } from 'vitest';
import type { Point } from '../config.ts';
import type { World } from '../ecs/world.ts';
import { grassRegion, useMap } from '../systems/testing.ts';
import { createWorld } from '../world.ts';
import { laneSample, liveLanes, spawnLane } from './lane.ts';

type Waypoints = readonly Point[];

/** A world whose map is one grass region with these lanes, given as their waypoints. */
function worldWith(lanes: readonly Waypoints[]): World {
  const world = createWorld({ seed: 1 });
  useMap(world, { regions: [[grassRegion()]], start: { x: 0, y: 0 }, lanes: lanes.map((waypoints) => ({ waypoints })) });
  return world;
}

describe('laneSample', () => {
  // An L: 6 tiles east, then 4 south. The corner's arc makes it a little shorter than 10.
  const world = worldWith([[{ x: 2, y: 3.5 }, { x: 8, y: 3.5 }, { x: 8, y: 7.5 }]]);

  it('is the spawn, heading along the first segment, at 0 and before it', () => {
    expect(laneSample(world, 0, 0)).toEqual({ x: 2, y: 3.5, angle: 0, distance: 0, atExit: false });
    expect(laneSample(world, 0, -1)).toEqual({ x: 2, y: 3.5, angle: 0, distance: 0, atExit: false });
  });

  it('is on the segment, mid-segment', () => {
    expect(laneSample(world, 0, 2.25)).toEqual({ x: 4.25, y: 3.5, angle: 0, distance: 2.25, atExit: false });
  });

  it('is the exit, heading along the last segment, at the lane’s length and past it', () => {
    const length = laneSample(world, 0, Infinity).distance;
    expect(length).toBeGreaterThan(9);
    expect(length).toBeLessThan(10);
    for (const distance of [length, length + 3]) {
      const sample = laneSample(world, 0, distance);
      expect(sample).toMatchObject({ distance: length, atExit: true, angle: Math.PI / 2 });
      expect(sample.x).toBeCloseTo(8, 12);
      expect(sample.y).toBeCloseTo(7.5, 12);
    }
    expect(laneSample(world, 0, length - 0.01).atExit).toBe(false);
  });

  it('throws for a lane the map doesn’t have', () => {
    expect(() => laneSample(world, 1, 0)).toThrow(/no lane 1/);
  });
});

describe('spawnLane', () => {
  const east = [{ x: 2, y: 3.5 }, { x: 12, y: 3.5 }];
  const south = [{ x: 3.5, y: 2 }, { x: 3.5, y: 12 }];

  it('puts every enemy on the first lane: until the lane schedule, it is the only live one', () => {
    const world = worldWith([east, south]);
    expect(liveLanes(world)).toEqual([0]);
    expect([1, 2, 3].map((n) => spawnLane(world, n))).toEqual([0, 0, 0]);
    expect(laneSample(world, spawnLane(world, 1), 0)).toMatchObject({ x: 2, y: 3.5 });
  });

  it('throws when the map has no lane', () => {
    const world = worldWith([]);
    expect(liveLanes(world)).toEqual([]);
    expect(() => spawnLane(world, 1)).toThrow(/no lane is live/);
  });
});

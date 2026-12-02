import { describe, expect, it } from 'vitest';
import { REGION_SIZE, type Point } from '../config.ts';
import type { World } from '../ecs/world.ts';
import { grassRegion, useMap } from '../systems/testing.ts';
import { createWorld } from '../world.ts';
import { laneSample, liveLanes, spawnLane } from './lane.ts';

type Waypoints = readonly Point[];

/** A world whose map is these rows of regions, each given as its lanes' waypoints, with the start at region (0, 0). */
function worldWith(regions: readonly (readonly (readonly Waypoints[])[])[]): World {
  const world = createWorld({ seed: 1 });
  useMap(world, {
    regions: regions.map((row) => row.map((lanes) => grassRegion(lanes.map((waypoints) => ({ waypoints }))))),
    start: { x: 0, y: 0 },
  });
  return world;
}

describe('laneSample', () => {
  // An L: 6 tiles east, then 4 south. The corner's arc makes it a little shorter than 10.
  const world = worldWith([[[[{ x: 2, y: 3.5 }, { x: 8, y: 3.5 }, { x: 8, y: 7.5 }]]]]);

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

  it('takes the live lanes in turn, in lane-index order, skipping dormant regions’ lanes', () => {
    // Regions in index order: start (0) with two lanes, then (1) with one, dormant.
    const world = worldWith([[[east, south], [east]]]);
    expect(liveLanes(world)).toEqual([0, 1]);
    expect([1, 2, 3, 4, 5].map((n) => spawnLane(world, n))).toEqual([0, 1, 0, 1, 0]);
  });

  it('skips dormant lanes listed before the start region’s', () => {
    // Region 0 is dormant with one lane, so the start region's lanes are 1 and 2.
    const world = createWorld({ seed: 1 });
    useMap(world, {
      regions: [[grassRegion([{ waypoints: east }]), grassRegion([{ waypoints: east }, { waypoints: south }])]],
      start: { x: 1, y: 0 },
    });
    expect([1, 2, 3].map((n) => spawnLane(world, n))).toEqual([1, 2, 1]);
    expect(laneSample(world, spawnLane(world, 1), 0)).toMatchObject({ x: REGION_SIZE + 2, y: 3.5 });
  });

  it('throws when no lane is live', () => {
    const world = worldWith([[[], [east]]]);
    expect(() => spawnLane(world, 1)).toThrow(/no lane is live/);
  });
});

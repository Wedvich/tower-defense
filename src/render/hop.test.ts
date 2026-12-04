import { describe, expect, it } from 'vitest';
import type { GameEvent } from '../sim/index.ts';
import { HOP_APEX, HOP_TICKS, Hops, hopLift, hopPose, type Hop } from './hop.ts';
import { CRATER_LAVA_HEIGHT } from './models/index.ts';
import { CRATER_RIM_HEIGHT } from './models/volcano.ts';

const CRATER = { x: 30.5, y: 30.5 } as const;
/** A lane's exit two tiles west of the crater's centre, as lanes end mid-side on the ring round the footprint. */
const HOP: Hop = { entity: 7, assetId: 'enemy.grunt', from: { x: 28.5, y: 30.5 }, to: CRATER, tick: 100 };

function leaked(entity: number, tick: number): GameEvent {
  return { type: 'enemyLeaked', entity, x: 28.5, y: 30.5, assetId: 'enemy.grunt', fill: 1, tick };
}

describe('hop path', () => {
  it('lifts off the ground, peaks at the apex once and lands on the lava', () => {
    expect(hopLift(0)).toBe(0);
    expect(hopLift(1)).toBeCloseTo(CRATER_LAVA_HEIGHT, 9);
    const samples = Array.from({ length: 1001 }, (_, i) => hopLift(i / 1000));
    const peak = Math.max(...samples);
    expect(peak).toBeCloseTo(HOP_APEX, 5);
    const at = samples.indexOf(peak) / 1000;
    // Rises to the apex, then only falls: one parabola, not a dip and a rise.
    expect(at).toBeGreaterThan(0.4);
    expect(at).toBeLessThan(0.6);
    for (let i = 1; i < samples.length; i++) {
      const [before, after] = [samples[i - 1] ?? 0, samples[i] ?? 0];
      if (i / 1000 <= at) expect(after).toBeGreaterThanOrEqual(before);
      else expect(after).toBeLessThanOrEqual(before);
    }
  });

  it('peaks just above the rim, whatever its height, and clears it where it crosses it', () => {
    // Follows the rim's height (~1.9, so about 2 tiles up), so a taller or lower rim moves the apex with it.
    expect(HOP_APEX).toBeGreaterThan(CRATER_RIM_HEIGHT);
    expect(HOP_APEX - CRATER_RIM_HEIGHT).toBeLessThanOrEqual(0.5);
    // The rim's crest is ~0.9 tiles from the centre: `RINGS[RIM]`'s radius in `models/volcano.ts` (the ring at
    // `CRATER_RIM_HEIGHT`; the next ring in, 0.72 at 1.86, is lower). Hard-coded, so a new ring table means checking it
    // again. From an exit 2 tiles out, the hop crosses the crest at 1.1 / 2 of the way.
    expect(hopLift(1.1 / 2)).toBeGreaterThan(CRATER_RIM_HEIGHT);
  });

  it('runs from the leak to the crater centre over HOP_TICKS of game time, facing the centre at rest', () => {
    expect(HOP_TICKS).toBe(24);
    expect(hopPose(HOP, 100)).toEqual({ x: 28.5, y: 30.5, lift: 0, yaw: 0, walked: undefined, fade: 1, health: undefined });

    const half = hopPose(HOP, 112);
    expect(half?.x).toBeCloseTo(29.5);
    expect(half?.y).toBeCloseTo(30.5);
    expect(half?.lift).toBeCloseTo(hopLift(0.5));

    const last = hopPose(HOP, 123.999);
    expect(last?.x).toBeCloseTo(CRATER.x, 3);
    expect(last?.lift).toBeCloseTo(CRATER_LAVA_HEIGHT, 2);
    expect(hopPose(HOP, 124)).toBeUndefined();

    // Facing the centre from any side.
    const north = hopPose({ ...HOP, from: { x: 30.5, y: 28.5 } }, 100);
    expect(north?.yaw).toBeCloseTo(Math.PI / 2);
  });

  it('holds at the start for a frame drawn before the leak’s tick', () => {
    expect(hopPose(HOP, 99.5)).toEqual(hopPose(HOP, 100));
  });
});

describe('Hops', () => {
  function drawn(hops: Hops, gameTicks: number): Map<number, number> {
    const lifts = new Map<number, number>();
    hops.each(gameTicks, (hop, pose) => lifts.set(hop.entity, pose.lift));
    return lifts;
  }

  it('starts a hop per enemyLeaked, keyed by its entity, from the leak toward the crater', () => {
    const hops = new Hops();
    hops.handle([leaked(1, 10), { type: 'enemyKilled', entity: 3, x: 0, y: 0, bounty: 1, tick: 10 }, leaked(2, 12)], CRATER);
    expect(hops.size).toBe(2);
    const poses: Hop[] = [];
    hops.each(12, (hop) => poses.push(hop));
    expect(poses.map(({ entity, to, tick }) => ({ entity, to, tick }))).toEqual([
      { entity: 1, to: CRATER, tick: 10 },
      { entity: 2, to: CRATER, tick: 12 },
    ]);
  });

  it('starts nothing on a map without a crater', () => {
    const hops = new Hops();
    hops.handle([leaked(1, 10)], null);
    expect(hops.size).toBe(0);
  });

  it('follows game time: frozen while it stands still, twice as far per frame at twice the ticks', () => {
    const hops = new Hops();
    hops.handle([leaked(1, 10)], CRATER);
    expect(drawn(hops, 14)).toEqual(drawn(hops, 14));
    // ×4 runs 4 ticks a frame: the same game time is the same pose, however many frames it took.
    expect(drawn(hops, 18).get(1)).toBeCloseTo(hopLift(8 / HOP_TICKS));
  });

  it('drops a hop once it lands, and every hop on clear', () => {
    const hops = new Hops();
    hops.handle([leaked(1, 10), leaked(2, 20)], CRATER);
    expect([...drawn(hops, 34).keys()]).toEqual([2]);
    expect(hops.size).toBe(1);
    hops.clear();
    expect(drawn(hops, 35).size).toBe(0);
  });
});

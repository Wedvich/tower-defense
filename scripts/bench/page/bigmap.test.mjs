import { describe, expect, it } from 'vitest';
import { Enemy, PathProgress, Tower } from '../../../src/sim/components.ts';
import { selectEvents, selectHud, selectMap } from '../../../src/sim/index.ts';
import { liveLanes } from '../../../src/sim/utils/lane.ts';
import { LONG_TEST_TIMEOUT_MS } from '../../../tests/support/timeouts.ts';
import { BIGMAP, bigmap } from './bigmap.ts';

/** The bench's timed span: `prepare` primes 600 ticks, then `sim` times 1200 (`run.mjs` defaults). */
const PRIME = 600;
const TIMED = 1200;

function count(world, def) {
  let n = 0;
  for (const _row of world.query(def)) n++;
  return n;
}

describe('bigmap scene', () => {
  it('builds the whole map with 60 towers and 400 enemies', () => {
    const world = bigmap.create();
    const map = selectMap(world);
    expect(map.regions).toHaveLength(9);
    expect(count(world, Tower)).toBe(BIGMAP.towers);
    expect(count(world, Enemy)).toBe(BIGMAP.enemies);
  });

  it('makes every lane live and puts enemies on each', () => {
    const world = bigmap.create();
    const lanes = selectMap(world).lanes.length;
    expect(lanes).toBe(4);
    expect(liveLanes(world)).toEqual([0, 1, 2, 3]);
    const perLane = Array.from({ length: lanes }, () => 0);
    for (const [, progress] of world.query(PathProgress)) perLane[progress.lane]++;
    expect(perLane).toEqual([100, 100, 100, 100]);
  });

  // Runs in CI, unlike the bench: a sim change that stops the scene's enemies leaking or dying fails here first (#218).
  // 1800 steps of 400 enemies and 60 towers take ~1.5 s alone, more next to other test files: hence the timeout.
  it('kills and leaks enemies on every lane during the timed span, and keeps at least 400 live', () => {
    const world = bigmap.create();
    for (let i = 0; i < PRIME; i++) bigmap.step(world);
    const before = selectHud(world);
    const laneOf = new Map();
    const laneKills = [0, 0, 0, 0];
    const laneLeaks = [0, 0, 0, 0];
    for (let i = 0; i < TIMED; i++) {
      // An enemy that leaves the field is gone after the step, so its lane is read before it.
      for (const [entity, progress] of world.query(PathProgress)) laneOf.set(entity, progress.lane);
      bigmap.step(world);
      for (const event of selectEvents(world)) {
        if (event.type === 'enemyKilled') laneKills[laneOf.get(event.entity)]++;
        if (event.type === 'enemyLeaked') laneLeaks[laneOf.get(event.entity)]++;
      }
    }
    const after = selectHud(world);

    const kills = after.kills - before.kills;
    const leaks = after.leaks - before.leaks;
    // A share far off the measured one means the scene changed. Since #454 (all four lanes live, 15 towers each, walked
    // at `BIGMAP.enemySpeed`) seeds 1-5 give 311 kills and 258 leaks; per lane (W, N, E, S) 85/81/63/82 kills and
    // 62/68/84/44 leaks. Floors sit over 30% under that: the scene is deterministic, so only a sim or scene change moves
    // it. On the west lane alone (#448) it was 318 and 293; at #331, on the old U, ~350 and ~120.
    expect(kills).toBeGreaterThan(200);
    expect(leaks).toBeGreaterThan(175);
    // A lane without towers only leaks, and one the scene's enemies skip neither kills nor leaks.
    for (const lane of [0, 1, 2, 3]) {
      expect(laneKills[lane], `kills on lane ${lane}`).toBeGreaterThan(40);
      expect(laneLeaks[lane], `leaks on lane ${lane}`).toBeGreaterThan(25);
    }
    expect(() => bigmap.assertFlow({ kills, leaks })).not.toThrow();
    // Top-up replaces every enemy that left; `Spawn` adds its waves on top.
    expect(count(world, Enemy)).toBeGreaterThanOrEqual(BIGMAP.enemies);
  }, LONG_TEST_TIMEOUT_MS);

  it('rejects a timed span where kills or leaks all but stopped', () => {
    expect(() => bigmap.assertFlow({ kills: 2, leaks: 369 })).toThrow(/bigmap scene broken: 2 kills/);
    expect(() => bigmap.assertFlow({ kills: 245, leaks: 244 })).not.toThrow();
  });
});

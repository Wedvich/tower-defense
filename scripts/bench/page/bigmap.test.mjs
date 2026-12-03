import { describe, expect, it } from 'vitest';
import { Enemy, Tower } from '../../../src/sim/components.ts';
import { selectHud, selectMap } from '../../../src/sim/index.ts';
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

  // Runs in CI, unlike the bench: a sim change that stops the scene's enemies leaking or dying fails here first (#218).
  // 1800 steps of 400 enemies and 60 towers take ~1.5 s alone, more next to other test files: hence the timeout.
  it('kills and leaks enemies during the timed span, and keeps at least 400 live', () => {
    const world = bigmap.create();
    for (let i = 0; i < PRIME; i++) bigmap.step(world);
    const before = selectHud(world);
    for (let i = 0; i < TIMED; i++) bigmap.step(world);
    const after = selectHud(world);

    const kills = after.kills - before.kills;
    const leaks = after.leaks - before.leaks;
    // At #331 the timed span saw ~350 kills and ~120 leaks; a share far off that means the scene changed.
    expect(kills).toBeGreaterThan(250);
    expect(leaks).toBeGreaterThan(80);
    expect(() => bigmap.assertFlow({ kills, leaks })).not.toThrow();
    // Top-up replaces every enemy that left; `Spawn` adds its waves on top.
    expect(count(world, Enemy)).toBeGreaterThanOrEqual(BIGMAP.enemies);
  }, LONG_TEST_TIMEOUT_MS);

  it('rejects a timed span where kills or leaks all but stopped', () => {
    expect(() => bigmap.assertFlow({ kills: 2, leaks: 369 })).toThrow(/bigmap scene broken: 2 kills/);
    expect(() => bigmap.assertFlow({ kills: 350, leaks: 120 })).not.toThrow();
  });
});

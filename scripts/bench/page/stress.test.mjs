import { describe, expect, it } from 'vitest';
import { selectHud } from '../../../src/sim/index.ts';
import { LONG_TEST_TIMEOUT_MS } from '../../../tests/support/timeouts.ts';
import { stress } from './stress.ts';

/** The bench's timed span: `prepare` primes 600 ticks, then `sim` times 1200 (`run.mjs` defaults). */
const PRIME = 600;
const TIMED = 1200;

describe('stress scene', () => {
  // Runs in CI, unlike the bench: a sim change that stops the scene's enemies leaking or dying fails here first (#218).
  it('kills and leaks enemies during the timed span', { timeout: LONG_TEST_TIMEOUT_MS }, () => {
    const world = stress.create();
    for (let i = 0; i < PRIME; i++) stress.step(world);
    const before = selectHud(world);
    for (let i = 0; i < TIMED; i++) stress.step(world);
    const after = selectHud(world);

    const kills = after.kills - before.kills;
    const leaks = after.leaks - before.leaks;
    // Since #448 the timed span sees 160 kills and 108 leaks (~140 and ~80 on the old U); a share far off that means
    // the scene changed.
    expect(kills).toBeGreaterThan(100);
    expect(leaks).toBeGreaterThan(50);
    expect(() => stress.assertFlow({ kills, leaks })).not.toThrow();
  });

  it('rejects a timed span where kills or leaks all but stopped', () => {
    expect(() => stress.assertFlow({ kills: 140, leaks: 0 })).toThrow(/stress scene broken: 140 kills and 0 leaks/);
    expect(() => stress.assertFlow({ kills: 0, leaks: 80 })).toThrow(/0 kills/);
    // main before #218: only the enemies `Spawn` builds itself still leak.
    expect(() => stress.assertFlow({ kills: 165, leaks: 1 })).toThrow(/1 leaks/);
    expect(() => stress.assertFlow({ kills: 90, leaks: 10 })).not.toThrow();
  });
});

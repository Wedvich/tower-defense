import { describe, expect, it } from 'vitest';
import { selectHud } from '../../../src/sim/index.ts';
import { assertStressFlow, createStressWorld, stressStep } from './stress.js';

/** The bench's timed span: `prepare` primes 600 ticks, then `sim` times 1200 (`run.mjs` defaults). */
const PRIME = 600;
const TIMED = 1200;

describe('stress scene', () => {
  // Runs in CI, unlike the bench: a sim change that stops the scene's enemies leaking or dying fails here first (#218).
  it('kills and leaks enemies during the timed span', () => {
    const world = createStressWorld();
    for (let i = 0; i < PRIME; i++) stressStep(world);
    const before = selectHud(world);
    for (let i = 0; i < TIMED; i++) stressStep(world);
    const after = selectHud(world);

    const kills = after.kills - before.kills;
    const leaks = after.leaks - before.leaks;
    // Before #182 the timed span saw ~140 kills and ~80 leaks; a share far off that means the scene changed.
    expect(kills).toBeGreaterThan(100);
    expect(leaks).toBeGreaterThan(50);
    expect(() => assertStressFlow({ kills, leaks })).not.toThrow();
  });

  it('rejects a timed span where kills or leaks all but stopped', () => {
    expect(() => assertStressFlow({ kills: 140, leaks: 0 })).toThrow(/0 leaks/);
    expect(() => assertStressFlow({ kills: 0, leaks: 80 })).toThrow(/0 kills/);
    // main before #218: only the enemies `Spawn` builds itself still leak.
    expect(() => assertStressFlow({ kills: 165, leaks: 1 })).toThrow(/1 leaks/);
    expect(() => assertStressFlow({ kills: 90, leaks: 10 })).not.toThrow();
  });
});

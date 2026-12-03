import { describe, expect, it } from 'vitest';
import { Projectile, Tower } from '../../src/sim/components.ts';
import { addTowerComponents } from '../../src/sim/utils/tower.ts';
import { createWorld, Position, selectClock, selectEvents, setupGame, step, type Entity } from '../../src/sim/index.ts';
import { LONG_TEST_TIMEOUT_MS } from '../support/timeouts.ts';

// Acceptance criteria from #165, seed 1: one `towerFired` per shot, for every tower that fires on a tick. A twin of the
// starting tower on its tile aims and fires exactly as it does, so the two always fire on the same tick.
const SEED = 1;
const ONE_MINUTE = 3600;

describe('towerFired with two towers firing on the same tick', () => {
  it('emits one towerFired per tower per shot, each naming its own tower and bolt launch', () => {
    const world = createWorld({ seed: SEED });
    setupGame(world);
    const [starting, ...others] = [...world.query(Tower, Position)].map(([, , position]) => position);
    if (starting === undefined || others.length > 0) throw new Error('expected only the starting tower');
    const twin = world.create();
    addTowerComponents((def, data) => world.add(twin, def, data), { x: Math.floor(starting.x), y: Math.floor(starting.y) });

    const seen = new Set<Entity>();
    let sharedTicks = 0;
    for (let i = 0; i < ONE_MINUTE; i++) {
      step(world);
      const { tick } = selectClock(world);
      const fired = selectEvents(world).filter((event) => event.type === 'towerFired');
      const spawned = [...world.query(Projectile)].filter(([bolt]) => !seen.has(bolt));
      for (const [bolt] of spawned) seen.add(bolt);

      expect(fired).toHaveLength(spawned.length);
      const shooters = spawned.map(([, projectile]) => projectile.source).sort((a, b) => a - b);
      expect(fired.map((event) => event.entity).sort((a, b) => a - b)).toEqual(shooters);
      for (const [, projectile] of spawned) {
        const event = fired.find((e) => e.entity === projectile.source);
        expect(event).toMatchObject({ angle: projectile.launchAngle, pitch: projectile.launchPitch, tick });
      }
      if (new Set(shooters).size === 2) sharedTicks++;
    }
    expect(sharedTicks).toBeGreaterThan(5);
  }, LONG_TEST_TIMEOUT_MS);
});

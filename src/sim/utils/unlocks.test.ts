import { describe, expect, it } from 'vitest';
import { STARTING_UNLOCKS, TOWER_TIERS, TOWER_TYPES } from '../config.ts';
import { Unlocks } from '../singletons.ts';
import { createWorld } from '../world.ts';
import { hasUnlock } from './unlocks.ts';

describe('unlocks', () => {
  it('starts a new world with every unlock a tier or a tower type requires granted, so all of them are buyable', () => {
    const world = createWorld({ seed: 1 });
    expect(world.singleton(Unlocks).granted).toEqual([...STARTING_UNLOCKS]);
    expect(STARTING_UNLOCKS).toContain('tower.acid');
    for (const { requires } of [...Object.values(TOWER_TIERS), ...Object.values(TOWER_TYPES)]) {
      if (requires !== null) expect(hasUnlock(world, requires)).toBe(true);
    }
  });

  it('says no once the unlock is taken away', () => {
    const world = createWorld({ seed: 1 });
    world.singleton(Unlocks).granted = [];
    expect(hasUnlock(world, 'upgrade.tier2')).toBe(false);
  });
});

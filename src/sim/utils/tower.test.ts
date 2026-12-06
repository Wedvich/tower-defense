import { describe, expect, it } from 'vitest';
import { Renderable, Tower } from '../components.ts';
import { TOWER_COST, TOWER_DAMAGE, TOWER_FIRE_INTERVAL_TICKS, TOWER_RANGE, TOWER_TIERS, TOWER_TYPES } from '../config.ts';
import { createWorld } from '../world.ts';
import { BUILDS } from './placement.ts';
import { addTowerComponents, BASIC_TOWER, tierStats } from './tower.ts';

describe('tierStats', () => {
  it("gives tier 1 today's tower numbers, so building a tower plays as before", () => {
    expect(tierStats('basic')).toEqual({ damage: TOWER_DAMAGE, fireIntervalTicks: TOWER_FIRE_INTERVAL_TICKS, range: TOWER_RANGE });
  });

  it('gives tier 2 double damage and more reach at the same fire interval (#607)', () => {
    expect(tierStats('basic.2')).toEqual({ damage: 10, fireIntervalTicks: TOWER_FIRE_INTERVAL_TICKS, range: 5.5 });
  });

  it('is what addTowerComponents writes onto a new tower, at tier 1 with its model', () => {
    const world = createWorld({ seed: 1 });
    const entity = world.create();
    addTowerComponents((def, data) => world.add(entity, def, data), { x: 2, y: 3 });
    expect(world.get(entity, Tower)).toMatchObject({ tier: 'basic', ...tierStats('basic') });
    expect(world.get(entity, Renderable)?.assetId).toBe(TOWER_TIERS.basic.assetId);
  });
});

describe('TOWER_TIERS', () => {
  it('builds towers from the basic row, so building and upgrading read one table', () => {
    expect(BUILDS.tower).toBe(BASIC_TOWER);
    expect(BASIC_TOWER).toEqual({ assetId: 'tower.basic', range: TOWER_RANGE, cost: TOWER_COST });
  });

  it('chains each tier to the one it upgrades from, one level up, within its type', () => {
    for (const tier of Object.values(TOWER_TIERS)) {
      if (tier.from === null) {
        expect(TOWER_TYPES[tier.type].base).toBe(tier.id);
        expect(tier.level).toBe(1);
        continue;
      }
      expect(TOWER_TIERS[tier.from].type).toBe(tier.type);
      expect(TOWER_TIERS[tier.from].level + 1).toBe(tier.level);
    }
  });

  it('prices tier 2 at 60 behind the upgrade.tier2 unlock, with its own model', () => {
    expect(TOWER_TIERS['basic.2']).toMatchObject({ from: 'basic', cost: 60, assetId: 'tower.basic.2', requires: 'upgrade.tier2' });
    expect(TOWER_TIERS.basic.requires).toBeNull();
  });
});

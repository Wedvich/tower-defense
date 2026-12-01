import { describe, expect, it } from 'vitest';
import { Bounty, Enemy, Health, LeakCost, Renderable, Selectable, Speed } from '../components.ts';
import { ENEMY_TYPES } from '../config.ts';
import { setupGame } from '../setup.ts';
import { createWorld } from '../world.ts';
import { addEnemyComponents } from './enemy.ts';
import { laneGeometry, spawnLane } from './lane.ts';

describe('addEnemyComponents', () => {
  it.each(['grunt', 'brute'] as const)('builds a selectable %s that records its type and its own stats', (name) => {
    const world = createWorld({ seed: 1 });
    setupGame(world);
    const type = ENEMY_TYPES[name];
    const entity = world.create();

    addEnemyComponents((def, data) => world.add(entity, def, data), laneGeometry(world, spawnLane(world)), type, 0);

    expect(world.get(entity, Enemy)).toEqual({ type: name });
    expect(world.has(entity, Selectable)).toBe(true);
    expect(world.get(entity, Health)).toEqual({ current: type.health, max: type.health });
    expect(world.get(entity, Speed)).toEqual({ tilesPerSecond: type.tilesPerSecond });
    expect(world.get(entity, LeakCost)).toEqual({ lives: type.livesPerLeak });
    expect(world.get(entity, Bounty)).toEqual({ gold: type.bounty });
    expect(world.get(entity, Renderable)).toEqual({ assetId: type.assetId });
  });

  it('keeps the type name of a modified copy of a row', () => {
    const world = createWorld({ seed: 1 });
    setupGame(world);
    const entity = world.create();

    addEnemyComponents((def, data) => world.add(entity, def, data), laneGeometry(world, spawnLane(world)), { ...ENEMY_TYPES.brute, health: 99 }, 0);

    expect(world.get(entity, Enemy)).toEqual({ type: 'brute' });
    expect(world.get(entity, Health)).toEqual({ current: 99, max: 99 });
  });
});

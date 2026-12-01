import { describe, expect, it } from 'vitest';
import { Enemy, Position, Renderable, Tower } from './components.ts';
import { TOWER_TILE } from './config.ts';
import { addTowerComponents } from './utils/tower.ts';
import type { Entity } from './ecs/world.ts';
import { selectEvents, selectHud } from './selectors.ts';
import { setupGame } from './setup.ts';
import { createWorld, step } from './world.ts';

describe('default game', () => {
  it('starts with one tower.basic inside the U', () => {
    const world = createWorld({ seed: 1 });
    setupGame(world);
    const towers = [...world.query(Tower, Position, Renderable)];
    expect(towers).toHaveLength(1);
    const [[, , position, renderable] = []] = towers;
    expect(position).toEqual({ x: TOWER_TILE.x + 0.5, y: TOWER_TILE.y + 0.5 });
    expect(renderable).toEqual({ assetId: 'tower.basic' });
  });

  // Brutes have no band until Martin decides their balance (#180). With seed 1 and brutes from the bag (#258), one tower
  // leaks 49 of 50 brutes and 76 of 350 grunts (21.7%), the first at tick 1493 (a brute); see TOWER_TURN_RATE in config.ts.
  it('with seed 1, leaks between 10% and 30% of spawned grunts over 10 minutes, and counts every brute', () => {
    const world = createWorld({ seed: 1 });
    setupGame(world);
    const kinds = new Map<Entity, string>();
    const spawned = new Map<string, number>();
    const leaked = new Map<string, number>();
    for (let i = 0; i < 36_000; i++) {
      for (const [entity, , { assetId }] of world.query(Enemy, Renderable)) {
        if (kinds.has(entity)) continue;
        kinds.set(entity, assetId);
        spawned.set(assetId, (spawned.get(assetId) ?? 0) + 1);
      }
      step(world);
      for (const event of selectEvents(world)) {
        if (event.type !== 'enemyLeaked') continue;
        const assetId = kinds.get(event.entity) ?? 'unknown';
        leaked.set(assetId, (leaked.get(assetId) ?? 0) + 1);
      }
    }
    const { kills, leaks } = selectHud(world);
    const grunts = spawned.get('enemy.grunt') ?? 0;
    const gruntLeaks = leaked.get('enemy.grunt') ?? 0;
    expect(gruntLeaks / grunts).toBeGreaterThanOrEqual(0.1);
    expect(gruntLeaks / grunts).toBeLessThanOrEqual(0.3);
    expect(spawned.get('enemy.brute')).toBeGreaterThan(0);
    expect([...leaked.keys()].filter((assetId) => assetId !== 'enemy.grunt' && assetId !== 'enemy.brute')).toEqual([]);
    expect(gruntLeaks + (leaked.get('enemy.brute') ?? 0)).toBe(leaks);
    expect(kills).toBeGreaterThan(leaks);
  });

  it('with seed 1 and a second tower at (9, 6), leaks nothing over 10 minutes, brutes included', () => {
    const world = createWorld({ seed: 1 });
    setupGame(world);
    const second = world.create();
    addTowerComponents((def, data) => world.add(second, def, data), { x: 9, y: 6 });
    for (let i = 0; i < 36_000; i++) step(world);
    const { kills, leaks } = selectHud(world);
    expect(leaks).toBe(0);
    expect(kills).toBeGreaterThan(390);
  });
});

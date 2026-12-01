import { describe, expect, it } from 'vitest';
import { Enemy, Position, Renderable, Tower } from './components.ts';
import { TOWER_TILE } from './config.ts';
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

  // Brutes have no band until Martin decides their balance (#180); today one tower leaks 48 of 50.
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
});

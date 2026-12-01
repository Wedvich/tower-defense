import { describe, expect, it } from 'vitest';
import { Health, Position } from '../components.ts';
import { selectEvents, selectHud } from '../selectors.ts';
import { PendingHits } from '../singletons.ts';
import { createWorld, step } from '../world.ts';
import { addEnemy, NO_SOURCE, stepN } from './testing.ts';

describe('ApplyDamage and Death', () => {
  it('a hit takes health and emits enemyHit; a hit to zero kills, counts one kill and emits enemyKilled', () => {
    const world = createWorld({ seed: 1 });
    const enemy = addEnemy(world, 3, 0);
    const hits = world.singleton(PendingHits).list;

    hits.push({ source: NO_SOURCE, target: enemy, damage: 4 });
    step(world);
    expect(world.get(enemy, Health)).toEqual({ current: 6, max: 10 });
    expect(selectEvents(world)).toEqual([{ type: 'enemyHit', entity: enemy, x: 3, y: 2.5, damage: 4, tick: 1 }]);
    expect(selectHud(world).kills).toBe(0);

    hits.push({ source: NO_SOURCE, target: enemy, damage: 6 });
    step(world);
    expect(world.exists(enemy)).toBe(false);
    expect(selectHud(world)).toMatchObject({ kills: 1, leaks: 0 });
    expect(selectEvents(world)).toEqual([
      { type: 'enemyHit', entity: enemy, x: 3, y: 2.5, damage: 6, tick: 2 },
      { type: 'enemyKilled', entity: enemy, x: 3, y: 2.5, tick: 2 },
    ]);

    stepN(world, 10);
    expect(selectHud(world).kills).toBe(1);
  });

  it('several lethal hits in one tick all hit, with full damage, and kill once', () => {
    const world = createWorld({ seed: 1 });
    const enemy = addEnemy(world, 3, 0);
    world.singleton(PendingHits).list.push({ source: NO_SOURCE, target: enemy, damage: 10 }, { source: NO_SOURCE, target: enemy, damage: 10 });
    step(world);
    expect(selectHud(world).kills).toBe(1);
    expect(selectEvents(world)).toEqual([
      { type: 'enemyHit', entity: enemy, x: 3, y: 2.5, damage: 10, tick: 1 },
      { type: 'enemyHit', entity: enemy, x: 3, y: 2.5, damage: 10, tick: 1 },
      { type: 'enemyKilled', entity: enemy, x: 3, y: 2.5, tick: 1 },
    ]);
    stepN(world, 10);
    expect(selectHud(world).kills).toBe(1);
  });

  it('ignores hits on entities that are gone or have no health, and never kills non-enemies', () => {
    const world = createWorld({ seed: 1 });
    const prop = world.create();
    world.add(prop, Position, { x: 1, y: 1 });
    const gone = addEnemy(world, 3, 0);
    world.destroy(gone);
    world.singleton(PendingHits).list.push({ source: NO_SOURCE, target: prop, damage: 5 }, { source: NO_SOURCE, target: gone, damage: 5 });
    step(world);
    expect(world.exists(prop)).toBe(true);
    expect(selectEvents(world)).toEqual([]);
    expect(world.singleton(PendingHits).list).toEqual([]);
  });
});

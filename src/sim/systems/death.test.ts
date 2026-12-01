import { describe, expect, it } from 'vitest';
import { Bounty, Health, Position } from '../components.ts';
import { ENEMY_TYPES, STARTING_GOLD } from '../config.ts';
import { selectEvents, selectHud } from '../selectors.ts';
import { Path, PendingHits } from '../singletons.ts';
import { addEnemyComponents } from '../utils/enemy.ts';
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
    expect(selectHud(world)).toMatchObject({ kills: 1, leaks: 0, gold: STARTING_GOLD + ENEMY_TYPES.grunt.bounty });
    expect(selectEvents(world)).toEqual([
      { type: 'enemyHit', entity: enemy, x: 3, y: 2.5, damage: 6, tick: 2 },
      { type: 'enemyKilled', entity: enemy, x: 3, y: 2.5, bounty: ENEMY_TYPES.grunt.bounty, tick: 2 },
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
      { type: 'enemyKilled', entity: enemy, x: 3, y: 2.5, bounty: ENEMY_TYPES.grunt.bounty, tick: 1 },
    ]);
    stepN(world, 10);
    expect(selectHud(world)).toMatchObject({ kills: 1, gold: STARTING_GOLD + ENEMY_TYPES.grunt.bounty });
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

  it("pays each enemy's own Bounty into gold: 4 for a brute, 1 for a grunt", () => {
    const world = createWorld({ seed: 1 });
    const brute = world.create();
    addEnemyComponents((def, data) => world.add(brute, def, data), world.singleton(Path), ENEMY_TYPES.brute, 3);
    const grunt = addEnemy(world, 4, 0);
    world.singleton(PendingHits).list.push({ source: NO_SOURCE, target: brute, damage: 40 }, { source: NO_SOURCE, target: grunt, damage: 10 });
    step(world);

    expect(selectHud(world)).toMatchObject({ kills: 2, gold: STARTING_GOLD + 5 });
    const killed = selectEvents(world).flatMap((event) => (event.type === 'enemyKilled' ? [[event.entity, event.bounty]] : []));
    expect(killed).toEqual([
      [brute, 4],
      [grunt, 1],
    ]);
  });

  it('still kills an enemy without Bounty, paying nothing', () => {
    const world = createWorld({ seed: 1 });
    const enemy = addEnemy(world, 3, 0);
    world.remove(enemy, Bounty);
    world.singleton(PendingHits).list.push({ source: NO_SOURCE, target: enemy, damage: 10 });
    step(world);

    expect(world.exists(enemy)).toBe(false);
    expect(selectHud(world)).toMatchObject({ kills: 1, gold: STARTING_GOLD });
    expect(selectEvents(world)).toContainEqual({ type: 'enemyKilled', entity: enemy, x: 3, y: 2.5, bounty: 0, tick: 1 });
  });

  it('pays nothing for a leak', () => {
    const world = createWorld({ seed: 1 });
    addEnemy(world, world.singleton(Path).length, 1.5);
    step(world);

    expect(selectHud(world)).toMatchObject({ leaks: 1, kills: 0, gold: STARTING_GOLD });
  });
});

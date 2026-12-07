import { describe, expect, it } from 'vitest';
import { Bounty, Health, Position } from '../components.ts';
import { ENEMY_TYPES, STARTING_GOLD } from '../config.ts';
import { selectEvents, selectHud } from '../selectors.ts';
import { PendingHits } from '../singletons.ts';
import { addEnemyComponents } from '../utils/enemy.ts';
import { step } from '../world.ts';
import { addEnemy, ANY_CONTACT, field, FIELD_LANE, fieldWorld, NO_SOURCE, pendingHit, START_LANE_INDEX, stepN } from './testing.ts';

describe('ApplyDamage and Death', () => {
  it('a hit takes health and emits enemyHit; a hit to zero kills, counts one kill and emits enemyKilled', () => {
    const world = fieldWorld();
    const enemy = addEnemy(world, 3, 0);
    const hits = world.singleton(PendingHits).list;

    hits.push(pendingHit(NO_SOURCE, enemy, 4, { x: 2.85, y: 2.45, height: 0.62 }));
    step(world);
    expect(world.get(enemy, Health)).toEqual({ current: 6, max: 10 });
    expect(selectEvents(world)).toEqual([{ type: 'enemyHit', entity: enemy, x: 2.85, y: 2.45, height: 0.62, assetId: 'enemy.grunt', damage: 4, armourDamage: 0, corroded: false, tick: 1 }]);
    expect(selectHud(world).kills).toBe(0);

    hits.push(pendingHit(NO_SOURCE, enemy, 6));
    step(world);
    expect(world.exists(enemy)).toBe(false);
    expect(selectHud(world)).toMatchObject({ kills: 1, leaks: 0, gold: STARTING_GOLD + ENEMY_TYPES.grunt.bounty });
    expect(selectEvents(world)).toEqual([
      { type: 'enemyHit', entity: enemy, ...ANY_CONTACT, assetId: 'enemy.grunt', damage: 6, armourDamage: 0, corroded: false, tick: 2 },
      { type: 'enemyKilled', entity: enemy, ...field(3, 2.5), bounty: ENEMY_TYPES.grunt.bounty, tick: 2 },
    ]);

    stepN(world, 10);
    expect(selectHud(world).kills).toBe(1);
  });

  it('several lethal hits in one tick all hit, with full damage, and kill once', () => {
    const world = fieldWorld();
    const enemy = addEnemy(world, 3, 0);
    world.singleton(PendingHits).list.push(pendingHit(NO_SOURCE, enemy, 10), pendingHit(NO_SOURCE, enemy, 10));
    step(world);
    expect(selectHud(world).kills).toBe(1);
    expect(selectEvents(world)).toEqual([
      { type: 'enemyHit', entity: enemy, ...ANY_CONTACT, assetId: 'enemy.grunt', damage: 10, armourDamage: 0, corroded: false, tick: 1 },
      { type: 'enemyHit', entity: enemy, ...ANY_CONTACT, assetId: 'enemy.grunt', damage: 10, armourDamage: 0, corroded: false, tick: 1 },
      { type: 'enemyKilled', entity: enemy, ...field(3, 2.5), bounty: ENEMY_TYPES.grunt.bounty, tick: 1 },
    ]);
    stepN(world, 10);
    expect(selectHud(world)).toMatchObject({ kills: 1, gold: STARTING_GOLD + ENEMY_TYPES.grunt.bounty });
  });

  it("names the target's model on every hit, the killing hit included, and '' for a target without one", () => {
    const world = fieldWorld();
    const brute = world.create();
    addEnemyComponents((def, data) => world.add(brute, def, data), world, START_LANE_INDEX, ENEMY_TYPES.brute, 3);
    const grunt = addEnemy(world, 4, 0);
    const prop = world.create();
    world.add(prop, Position, { x: 1, y: 1 });
    world.add(prop, Health, { current: 3, max: 3 });
    world.singleton(PendingHits).list.push(
      pendingHit(NO_SOURCE, grunt, 1),
      // Lethal: armour counts at most double, so twice the armour and the health always kills (see splitHit).
      pendingHit(NO_SOURCE, brute, 2 * ENEMY_TYPES.brute.armour + ENEMY_TYPES.brute.health),
      pendingHit(NO_SOURCE, prop, 1),
    );
    step(world);

    expect(world.exists(brute)).toBe(false);
    const hits = selectEvents(world).flatMap((event) => (event.type === 'enemyHit' ? [[event.entity, event.assetId]] : []));
    expect(hits).toEqual([
      [grunt, ENEMY_TYPES.grunt.assetId],
      [brute, ENEMY_TYPES.brute.assetId],
      [prop, ''],
    ]);
    expect(ENEMY_TYPES.brute.assetId).toBe('enemy.brute');
  });

  it('ignores hits on entities that are gone or have no health, and never kills non-enemies', () => {
    const world = fieldWorld();
    const prop = world.create();
    world.add(prop, Position, { x: 1, y: 1 });
    const gone = addEnemy(world, 3, 0);
    world.destroy(gone);
    world.singleton(PendingHits).list.push(pendingHit(NO_SOURCE, prop, 5), pendingHit(NO_SOURCE, gone, 5));
    step(world);
    expect(world.exists(prop)).toBe(true);
    expect(selectEvents(world)).toEqual([]);
    expect(world.singleton(PendingHits).list).toEqual([]);
  });

  it("pays each enemy's own Bounty into gold: 4 for a brute, 1 for a grunt", () => {
    const world = fieldWorld();
    const brute = world.create();
    addEnemyComponents((def, data) => world.add(brute, def, data), world, START_LANE_INDEX, ENEMY_TYPES.brute, 3);
    const grunt = addEnemy(world, 4, 0);
    world.singleton(PendingHits).list.push(pendingHit(NO_SOURCE, brute, 40), pendingHit(NO_SOURCE, grunt, 10));
    step(world);

    expect(selectHud(world)).toMatchObject({ kills: 2, gold: STARTING_GOLD + 5 });
    const killed = selectEvents(world).flatMap((event) => (event.type === 'enemyKilled' ? [[event.entity, event.bounty]] : []));
    expect(killed).toEqual([
      [brute, 4],
      [grunt, 1],
    ]);
  });

  it('still kills an enemy without Bounty, paying nothing', () => {
    const world = fieldWorld();
    const enemy = addEnemy(world, 3, 0);
    world.remove(enemy, Bounty);
    world.singleton(PendingHits).list.push(pendingHit(NO_SOURCE, enemy, 10));
    step(world);

    expect(world.exists(enemy)).toBe(false);
    expect(selectHud(world)).toMatchObject({ kills: 1, gold: STARTING_GOLD });
    expect(selectEvents(world)).toContainEqual({ type: 'enemyKilled', entity: enemy, ...field(3, 2.5), bounty: 0, tick: 1 });
  });

  it('pays nothing for a leak', () => {
    const world = fieldWorld();
    addEnemy(world, FIELD_LANE.length, 1.5);
    step(world);

    expect(selectHud(world)).toMatchObject({ leaks: 1, kills: 0, gold: STARTING_GOLD });
  });
});

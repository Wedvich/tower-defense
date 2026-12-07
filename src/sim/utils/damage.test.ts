import { describe, expect, it } from 'vitest';
import { enqueueCommand } from '../commands.ts';
import { Armour, Health, Position, Tower, TowerStats } from '../components.ts';
import { ENEMY_HEALTH } from '../config.ts';
import type { Entity, World } from '../ecs/world.ts';
import { selectEvents, selectHud } from '../selectors.ts';
import { setupGame } from '../setup.ts';
import { PendingHits } from '../singletons.ts';
import { addEnemy, addTower, field, fieldWorld, NO_SOURCE, pendingHit, stepN } from '../systems/testing.ts';
import { splitHit } from './damage.ts';
import { createWorld, step } from '../world.ts';
import { LONG_TEST_TIMEOUT_MS } from '../../../tests/support/timeouts.ts';

function hit(world: World, source: Entity, target: Entity, damage: number): void {
  world.singleton(PendingHits).list.push(pendingHit(source, target, damage));
}

function stats(world: World, tower: Entity): { kills: number; damageDealt: number } | undefined {
  return world.get(tower, TowerStats);
}

function towers(world: World): Entity[] {
  return [...world.query(Tower)].map(([entity]) => entity);
}

describe('tower stats', () => {
  it('credits each tower the damage it removed, and the kill to the tower whose hit crossed zero', () => {
    const world = fieldWorld();
    const first = addTower(world, 1.5, 1.5);
    const second = addTower(world, 3.5, 1.5);
    const enemy = addEnemy(world, 3, 0);

    hit(world, first, enemy, 4);
    hit(world, first, enemy, 4);
    step(world);
    expect(stats(world, first)).toEqual({ kills: 0, damageDealt: 8 });

    hit(world, second, enemy, 4);
    step(world);
    expect(world.exists(enemy)).toBe(false);
    expect(stats(world, first)).toEqual({ kills: 0, damageDealt: 8 });
    // Health 10: the second tower removed the last 2 of its 4, and took the kill.
    expect(stats(world, second)).toEqual({ kills: 1, damageDealt: 2 });
    expect(selectHud(world).kills).toBe(1);
  });

  it('counts a hit that lands exactly on zero as the kill, with no overkill', () => {
    const world = fieldWorld();
    const tower = addTower(world, 1.5, 1.5);
    const enemy = addEnemy(world, 3, 0);

    hit(world, tower, enemy, 10);
    step(world);
    expect(stats(world, tower)).toEqual({ kills: 1, damageDealt: 10 });
  });

  it('splits one tick between two towers in the order the hits land: the second, lethal hit takes the kill', () => {
    function tick(order: 'firstThenSecond' | 'secondThenFirst'): { first: unknown; second: unknown } {
      const world = fieldWorld();
      const first = addTower(world, 1.5, 1.5);
      const second = addTower(world, 3.5, 1.5);
      const enemy = addEnemy(world, 3, 0);
      if (order === 'firstThenSecond') {
        hit(world, first, enemy, 4);
        hit(world, second, enemy, 8);
      } else {
        hit(world, second, enemy, 8);
        hit(world, first, enemy, 4);
      }
      step(world);
      expect(selectHud(world).kills).toBe(1);
      return { first: stats(world, first), second: stats(world, second) };
    }

    expect(tick('firstThenSecond')).toEqual({ first: { kills: 0, damageDealt: 4 }, second: { kills: 1, damageDealt: 6 } });
    expect(tick('secondThenFirst')).toEqual({ first: { kills: 1, damageDealt: 2 }, second: { kills: 0, damageDealt: 8 } });
  });

  it('credits damage but no kill for taking a non-enemy to zero', () => {
    const world = fieldWorld();
    const tower = addTower(world, 1.5, 1.5);
    const prop = world.create();
    world.add(prop, Position, { x: 1, y: 1 });
    world.add(prop, Health, { current: 3, max: 3 });

    hit(world, tower, prop, 5);
    step(world);

    expect(stats(world, tower)).toEqual({ kills: 0, damageDealt: 3 });
    expect(selectHud(world).kills).toBe(0);
  });

  it('credits nothing for overkill, or for a bolt landing on an enemy that died earlier the same tick', () => {
    const world = fieldWorld();
    const killer = addTower(world, 1.5, 1.5);
    const late = addTower(world, 3.5, 1.5);
    const enemy = addEnemy(world, 3, 0);
    world.add(enemy, Health, { current: 3, max: 10 });

    hit(world, killer, enemy, 5);
    hit(world, late, enemy, 5);
    step(world);

    expect(stats(world, killer)).toEqual({ kills: 1, damageDealt: 3 });
    expect(stats(world, late)).toEqual({ kills: 0, damageDealt: 0 });
    expect(selectHud(world).kills).toBe(1);
  });

  it('credits nobody when the source tower is gone, and a leak credits nobody', () => {
    const world = fieldWorld();
    const tower = addTower(world, 1.5, 1.5);
    const gone = addTower(world, 3.5, 1.5);
    world.destroy(gone);
    const enemy = addEnemy(world, 3, 0);

    hit(world, gone, enemy, 10);
    step(world);
    expect(world.exists(enemy)).toBe(false);
    expect(selectHud(world).kills).toBe(1);
    expect(stats(world, tower)).toEqual({ kills: 0, damageDealt: 0 });

    addEnemy(world, 1000, 1);
    step(world);
    expect(selectHud(world).leaks).toBe(1);
    expect(stats(world, tower)).toEqual({ kills: 0, damageDealt: 0 });
  });

  it('starts the starting tower and every placed tower at zero', () => {
    const world = fieldWorld();
    setupGame(world);
    expect(towers(world).map((tower) => stats(world, tower))).toEqual([{ kills: 0, damageDealt: 0 }]);

    enqueueCommand(world, { type: 'placeTower', ...field(5, 3) });
    step(world);
    expect(towers(world).map((tower) => stats(world, tower))).toEqual([
      { kills: 0, damageDealt: 0 },
      { kills: 0, damageDealt: 0 },
    ]);
  });

  it('in a real game with two towers, they kill everything GameState counts, the same way for the same seed', () => {
    function play(): { kills: number; perTower: ({ kills: number; damageDealt: number } | undefined)[] } {
      const world = createWorld({ seed: 7 });
      setupGame(world);
      // The start region's (1, 12), beside the starting tower in the west lane's kink.
      enqueueCommand(world, { type: 'placeTower', ...field(-1, 10) });
      stepN(world, 10_000);
      return { kills: selectHud(world).kills, perTower: towers(world).map((tower) => structuredClone(stats(world, tower))) };
    }

    const run = play();
    expect(run.kills).toBeGreaterThan(0);
    expect(run.perTower).toHaveLength(2);
    expect(run.perTower.every((tower) => (tower?.kills ?? 0) > 0)).toBe(true);
    expect(run.perTower.reduce((sum, tower) => sum + (tower?.kills ?? 0), 0)).toBe(run.kills);
    expect(run.perTower.reduce((sum, tower) => sum + (tower?.damageDealt ?? 0), 0)).toBeGreaterThanOrEqual(run.kills * ENEMY_HEALTH);
    expect(play()).toEqual(run);
  }, LONG_TEST_TIMEOUT_MS);
});

describe('armour (#645)', () => {
  /** A standing grunt given `armour` armour (of at least 10) and `health` health. */
  function armoured(world: World, armour: number, health = 20): Entity {
    const enemy = addEnemy(world, 3, 0);
    world.add(enemy, Health, { current: health, max: health });
    world.add(enemy, Armour, { current: armour, max: Math.max(armour, 10) });
    return enemy;
  }

  type Broken = { entity: Entity; x: number; y: number; tick: number };

  /** This step's hits as `[armourDamage, damage]`, and its `armourBroken` events. */
  function landed(world: World): { hits: [number, number][]; broken: Broken[] } {
    const hits: [number, number][] = [];
    const broken: Broken[] = [];
    for (const event of selectEvents(world)) {
      if (event.type === 'enemyHit') hits.push([event.armourDamage, event.damage]);
      if (event.type === 'armourBroken') broken.push({ entity: event.entity, x: event.x, y: event.y, tick: event.tick });
    }
    return { hits, broken };
  }

  it('blocks half of a 5 bolt: 2.5 off armour, nothing off health, and the tower is credited the 2.5', () => {
    const world = fieldWorld();
    const tower = addTower(world, 1.5, 1.5);
    const enemy = armoured(world, 10);

    hit(world, tower, enemy, 5);
    step(world);

    expect(world.get(enemy, Armour)).toEqual({ current: 7.5, max: 10 });
    expect(world.get(enemy, Health)).toEqual({ current: 20, max: 20 });
    expect(landed(world)).toEqual({ hits: [[2.5, 0]], broken: [] });
    expect(stats(world, tower)).toEqual({ kills: 0, damageDealt: 2.5 });
  });

  it('blocks at most ARMOUR_BLOCK: a 10 bolt takes 5, a 30 hit 25', () => {
    const world = fieldWorld();
    const enemy = armoured(world, 40);

    hit(world, NO_SOURCE, enemy, 10);
    hit(world, NO_SOURCE, enemy, 30);
    step(world);

    expect(world.get(enemy, Armour)?.current).toBe(10);
    expect(world.get(enemy, Health)?.current).toBe(20);
    expect(landed(world)).toEqual({ hits: [[5, 0], [25, 0]], broken: [] });
    expect([5, 10, 30].map((damage) => splitHit(damage, 100, false))).toEqual([
      { armour: 2.5, health: 0 },
      { armour: 5, health: 0 },
      { armour: 25, health: 0 },
    ]);
  });

  it('carries a hit that empties the armour into health in proportion: a 5 bolt on 1 armour does 3 to health, and breaks it once', () => {
    const world = fieldWorld();
    const tower = addTower(world, 1.5, 1.5);
    const enemy = armoured(world, 1);
    const at = world.get(enemy, Position);
    if (at === undefined) throw new Error('no position');

    hit(world, tower, enemy, 5);
    step(world);

    expect(world.get(enemy, Armour)?.current).toBe(0);
    expect(world.get(enemy, Health)?.current).toBe(17);
    expect(landed(world)).toEqual({ hits: [[1, 3]], broken: [{ entity: enemy, x: at.x, y: at.y, tick: 1 }] });
    expect(stats(world, tower)).toEqual({ kills: 0, damageDealt: 4 });

    // With the armour gone every hit is health, and it never breaks again.
    hit(world, tower, enemy, 5);
    hit(world, tower, enemy, 5);
    step(world);
    expect(world.get(enemy, Health)?.current).toBe(7);
    expect(landed(world)).toEqual({ hits: [[0, 5], [0, 5]], broken: [] });
  });

  it('breaks the armour once when a hit empties it exactly, or when the second of a tick’s hits does, taking no health on the boundary', () => {
    const world = fieldWorld();
    const exact = armoured(world, 2.5);
    const twice = armoured(world, 5);

    hit(world, NO_SOURCE, exact, 5);
    hit(world, NO_SOURCE, twice, 5);
    hit(world, NO_SOURCE, twice, 5);
    hit(world, NO_SOURCE, twice, 5);
    step(world);

    expect(world.get(exact, Health)?.current).toBe(20);
    expect(world.get(twice, Health)?.current).toBe(15);
    expect(landed(world).hits).toEqual([[2.5, 0], [2.5, 0], [2.5, 0], [0, 5]]);
    expect(landed(world).broken.map(({ entity }) => entity)).toEqual([exact, twice]);
  });

  it('lands a hit on an enemy without armour all on health, with armourDamage 0 and no Armour added', () => {
    const world = fieldWorld();
    const enemy = addEnemy(world, 3, 0);

    hit(world, NO_SOURCE, enemy, 5);
    step(world);

    expect(world.has(enemy, Armour)).toBe(false);
    expect(world.get(enemy, Health)?.current).toBe(ENEMY_HEALTH - 5);
    expect(landed(world)).toEqual({ hits: [[0, 5]], broken: [] });
    expect(splitHit(5, 0, false)).toEqual({ armour: 0, health: 5 });
  });

  it('kills an armoured enemy only through health, and credits the kill to the hit that crossed zero', () => {
    const world = fieldWorld();
    const tower = addTower(world, 1.5, 1.5);
    const enemy = armoured(world, 1, 2);

    hit(world, tower, enemy, 5);
    step(world);

    expect(world.exists(enemy)).toBe(false);
    expect(landed(world).hits).toEqual([[1, 3]]);
    // The 1 armour and the 2 health it had: the carry's third point of health is overkill.
    expect(stats(world, tower)).toEqual({ kills: 1, damageDealt: 3 });
  });
});

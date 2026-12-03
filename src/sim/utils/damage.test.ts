import { describe, expect, it } from 'vitest';
import { enqueueCommand } from '../commands.ts';
import { Health, Position, Tower, TowerStats } from '../components.ts';
import { ENEMY_HEALTH } from '../config.ts';
import type { Entity, World } from '../ecs/world.ts';
import { selectHud } from '../selectors.ts';
import { setupGame } from '../setup.ts';
import { PendingHits } from '../singletons.ts';
import { addEnemy, addTower, field, fieldWorld, pendingHit, stepN } from '../systems/testing.ts';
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

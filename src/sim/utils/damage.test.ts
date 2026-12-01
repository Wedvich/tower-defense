import { describe, expect, it } from 'vitest';
import { enqueueCommand } from '../commands.ts';
import { Health, Tower, TowerStats } from '../components.ts';
import { ENEMY_HEALTH } from '../config.ts';
import type { Entity, World } from '../ecs/world.ts';
import { selectHud } from '../selectors.ts';
import { setupGame } from '../setup.ts';
import { PendingHits } from '../singletons.ts';
import { addEnemy, addTower, stepN } from '../systems/testing.ts';
import { createWorld, step } from '../world.ts';

function hit(world: World, source: Entity, target: Entity, damage: number): void {
  world.singleton(PendingHits).list.push({ source, target, damage });
}

function stats(world: World, tower: Entity): { kills: number; damageDealt: number } | undefined {
  return world.get(tower, TowerStats);
}

function towers(world: World): Entity[] {
  return [...world.query(Tower)].map(([entity]) => entity);
}

describe('tower stats', () => {
  it('credits each tower the damage it removed, and the kill to the tower whose hit crossed zero', () => {
    const world = createWorld({ seed: 1 });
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
    const world = createWorld({ seed: 1 });
    const tower = addTower(world, 1.5, 1.5);
    const enemy = addEnemy(world, 3, 0);

    hit(world, tower, enemy, 10);
    step(world);
    expect(stats(world, tower)).toEqual({ kills: 1, damageDealt: 10 });
  });

  it('credits nothing for overkill, or for a bolt landing on an enemy that died earlier the same tick', () => {
    const world = createWorld({ seed: 1 });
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
    const world = createWorld({ seed: 1 });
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
    const world = createWorld({ seed: 1 });
    setupGame(world);
    expect(towers(world).map((tower) => stats(world, tower))).toEqual([{ kills: 0, damageDealt: 0 }]);

    enqueueCommand(world, { type: 'placeTower', x: 5, y: 3 });
    step(world);
    expect(towers(world).map((tower) => stats(world, tower))).toEqual([
      { kills: 0, damageDealt: 0 },
      { kills: 0, damageDealt: 0 },
    ]);
  });

  it('in a real game, the towers kill everything GameState counts, the same way for the same seed', () => {
    function play(): { kills: number; perTower: ({ kills: number; damageDealt: number } | undefined)[] } {
      const world = createWorld({ seed: 7 });
      setupGame(world);
      stepN(world, 10_000);
      return { kills: selectHud(world).kills, perTower: towers(world).map((tower) => structuredClone(stats(world, tower))) };
    }

    const run = play();
    expect(run.kills).toBeGreaterThan(0);
    expect(run.perTower.reduce((sum, tower) => sum + (tower?.kills ?? 0), 0)).toBe(run.kills);
    expect(run.perTower[0]?.damageDealt).toBeGreaterThanOrEqual(run.kills * ENEMY_HEALTH);
    expect(play()).toEqual(run);
  });
});

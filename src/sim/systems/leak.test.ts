import { describe, expect, it } from 'vitest';
import { Enemy } from '../components.ts';
import { LIVES_PER_LEAK, PATH_WAYPOINTS, SPAWN_INTERVAL_TICKS, STARTING_LIVES } from '../config.ts';
import { selectEvents, selectHud } from '../selectors.ts';
import { setupGame } from '../setup.ts';
import { GameState, PendingHits } from '../singletons.ts';
import { pathLength } from '../utils/path.ts';
import { createWorld, step } from '../world.ts';
import { addEnemy, NO_SOURCE, stepN } from './testing.ts';

const LENGTH = pathLength(PATH_WAYPOINTS);

describe('Leak', () => {
  it('costs lives, counts one leak, emits one event and destroys the enemy, exactly once', () => {
    const world = createWorld({ seed: 1 });
    const enemy = addEnemy(world, LENGTH - 0.01, 1.5);
    const bystander = addEnemy(world, 0, 1.5);

    step(world);

    expect(world.exists(enemy)).toBe(false);
    expect(world.exists(bystander)).toBe(true);
    expect(selectHud(world)).toMatchObject({ lives: STARTING_LIVES - LIVES_PER_LEAK, leaks: 1, kills: 0 });
    expect(selectEvents(world)).toEqual([{ type: 'enemyLeaked', entity: enemy, tick: 1 }]);

    stepN(world, 10);
    expect(selectHud(world)).toMatchObject({ lives: STARTING_LIVES - LIVES_PER_LEAK, leaks: 1 });
  });

  it('lets lives go below zero', () => {
    const world = createWorld({ seed: 1 });
    world.singleton(GameState).lives = 0;
    addEnemy(world, LENGTH, 1.5);
    addEnemy(world, LENGTH, 1.5);
    step(world);
    expect(selectHud(world)).toMatchObject({ lives: -2 * LIVES_PER_LEAK, leaks: 2 });
  });

  it('does not count an enemy that died this tick, even at the end of the path: it is a kill', () => {
    const world = createWorld({ seed: 1 });
    const enemy = addEnemy(world, LENGTH - 0.01, 1.5);
    world.singleton(PendingHits).list.push({ source: NO_SOURCE, target: enemy, damage: 10 });

    step(world);

    expect(world.exists(enemy)).toBe(false);
    expect(selectHud(world)).toMatchObject({ lives: STARTING_LIVES, leaks: 0, kills: 1 });
    expect(selectEvents(world).map(({ type }) => type)).toEqual(['enemyHit', 'enemyKilled']);
  });

  it('in a real game, every spawned enemy is counted once: killed, leaked or still on the path', () => {
    const world = createWorld({ seed: 1 });
    setupGame(world);
    stepN(world, 10_000);
    const { kills, leaks, lives } = selectHud(world);
    const alive = [...world.query(Enemy)].length;
    expect(kills + leaks + alive).toBe(Math.floor((10_000 - 1) / SPAWN_INTERVAL_TICKS) + 1);
    expect(leaks).toBeGreaterThan(0);
    expect(lives).toBe(STARTING_LIVES - leaks * LIVES_PER_LEAK);
  });
});

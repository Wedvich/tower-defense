import { describe, expect, it } from 'vitest';
import { Enemy, LeakCost, PathProgress } from '../components.ts';
import type { Entity, World } from '../ecs/world.ts';
import { LIVES_PER_LEAK, STARTING_LIVES, type Point } from '../config.ts';
import { selectEvents, selectHud, selectMap } from '../selectors.ts';
import { setupGame } from '../setup.ts';
import { GameState, PendingHits, Spawner } from '../singletons.ts';
import { createWorld, step } from '../world.ts';
import { addEnemy, NO_SOURCE, pendingHit, START_LANE, START_LANE_INDEX, stepN } from './testing.ts';

const LENGTH = START_LANE.length;

/** The last waypoint of lane `lane` in `world`'s map: where its enemies leave it. */
function exitOf(world: World, lane: number): Point {
  const exit = selectMap(world).lanes[lane]?.waypoints.at(-1);
  if (exit === undefined) throw new Error(`no lane ${lane}`);
  return exit;
}

describe('Leak', () => {
  it('costs lives, counts one leak, emits one event and destroys the enemy, exactly once', () => {
    const world = createWorld({ seed: 1 });
    const enemy = addEnemy(world, LENGTH - 0.01, 1.5);
    const bystander = addEnemy(world, 0, 1.5);

    step(world);

    expect(world.exists(enemy)).toBe(false);
    expect(world.exists(bystander)).toBe(true);
    expect(selectHud(world)).toMatchObject({ lives: STARTING_LIVES - LIVES_PER_LEAK, leaks: 1, kills: 0 });
    expect(selectEvents(world)).toEqual([{ type: 'enemyLeaked', entity: enemy, ...exitOf(world, START_LANE_INDEX), tick: 1 }]);

    stepN(world, 10);
    expect(selectHud(world)).toMatchObject({ lives: STARTING_LIVES - LIVES_PER_LEAK, leaks: 1 });
  });

  it('costs each enemy its own LeakCost: 2 lives for a brute, 1 for a grunt', () => {
    const world = createWorld({ seed: 1 });
    addEnemy(world, LENGTH, 1.5, 2);
    step(world);
    expect(selectHud(world)).toMatchObject({ lives: STARTING_LIVES - 2, leaks: 1 });
    addEnemy(world, LENGTH, 1.5, 1);
    step(world);
    expect(selectHud(world)).toMatchObject({ lives: STARTING_LIVES - 3, leaks: 2 });
  });

  it("leaks at the exit of the enemy's own lane, on any lane", () => {
    const world = createWorld({ seed: 1 });
    const lanes = selectMap(world).lanes;
    expect(lanes.length).toBeGreaterThan(1);
    const enemies = lanes.map((_lane, index) => addEnemy(world, Number.MAX_SAFE_INTEGER, 1.5, 1, index));
    step(world);
    const leaks = selectEvents(world).filter((event) => event.type === 'enemyLeaked');
    expect(leaks).toEqual(enemies.map((entity, lane) => expect.objectContaining({ entity, ...exitOf(world, lane) })));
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
    world.singleton(PendingHits).list.push(pendingHit(NO_SOURCE, enemy, 10));

    step(world);

    expect(world.exists(enemy)).toBe(false);
    expect(selectHud(world)).toMatchObject({ lives: STARTING_LIVES, leaks: 0, kills: 1 });
    expect(selectEvents(world).map(({ type }) => type)).toEqual(['enemyHit', 'enemyKilled']);
  });

  it('in a real game, every spawned enemy is counted once (killed, leaked or still on the path), and costs its own lives', () => {
    const world = createWorld({ seed: 1 });
    setupGame(world);
    const costs = new Map<Entity, number>();
    const lanes = new Map<Entity, number>();
    const leakedBy = new Map<string, number>();
    for (let i = 0; i < 10_000; i++) {
      for (const [entity, cost] of world.query(LeakCost)) costs.set(entity, cost.lives);
      for (const [entity, progress] of world.query(PathProgress)) lanes.set(entity, progress.lane);
      step(world);
      for (const event of selectEvents(world)) {
        if (event.type !== 'enemyLeaked') continue;
        expect({ x: event.x, y: event.y }).toEqual(exitOf(world, lanes.get(event.entity) ?? -1));
        const lives = costs.get(event.entity) ?? Number.NaN;
        leakedBy.set(`${lives}`, (leakedBy.get(`${lives}`) ?? 0) + 1);
      }
    }
    const { kills, leaks, lives } = selectHud(world);
    const alive = [...world.query(Enemy)].length;
    expect(kills + leaks + alive).toBe(world.singleton(Spawner).spawned);
    expect(kills + leaks + alive).toBeGreaterThan(50);
    const grunts = leakedBy.get(`${LIVES_PER_LEAK}`) ?? 0;
    const brutes = leakedBy.get('2') ?? 0;
    expect(grunts).toBeGreaterThan(0);
    expect(grunts + brutes).toBe(leaks);
    expect(lives).toBe(STARTING_LIVES - grunts * LIVES_PER_LEAK - brutes * 2);
  });
});

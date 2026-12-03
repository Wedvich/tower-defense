import { describe, expect, it } from 'vitest';
import { Enemy, LeakCost, PathProgress } from '../components.ts';
import type { Entity, World } from '../ecs/world.ts';
import { LIVES_PER_LEAK, STARTING_LIVES, type Point } from '../config.ts';
import { selectEvents, selectHud, selectMap, selectVolcano } from '../selectors.ts';
import { setupGame } from '../setup.ts';
import { GameState, PendingHits, Spawner, Volcano } from '../singletons.ts';
import { eruptionThreshold } from '../utils/volcano.ts';
import { createWorld, step } from '../world.ts';
import { addEnemy, FIELD_LANE, fieldWorld, NO_SOURCE, pendingHit, START_LANE_INDEX, stepN } from './testing.ts';

const LENGTH = FIELD_LANE.length;

/** The last waypoint of lane `lane` in `world`'s map: where its enemies leave it. */
function exitOf(world: World, lane: number): Point {
  const exit = selectMap(world).lanes[lane]?.waypoints.at(-1);
  if (exit === undefined) throw new Error(`no lane ${lane}`);
  return exit;
}

describe('Leak', () => {
  it('fills the meter, costs lives, counts one leak, emits one event and destroys the enemy, exactly once', () => {
    const world = fieldWorld();
    const enemy = addEnemy(world, LENGTH - 0.01, 1.5);
    const bystander = addEnemy(world, 0, 1.5);

    step(world);

    expect(world.exists(enemy)).toBe(false);
    expect(world.exists(bystander)).toBe(true);
    expect(selectHud(world)).toMatchObject({ lives: STARTING_LIVES - LIVES_PER_LEAK, leaks: 1, kills: 0 });
    expect(selectVolcano(world)).toMatchObject({ fill: LIVES_PER_LEAK, eruptions: 0 });
    expect(selectEvents(world)).toEqual([
      { type: 'enemyLeaked', entity: enemy, ...exitOf(world, START_LANE_INDEX), assetId: 'enemy.grunt', fill: LIVES_PER_LEAK, tick: 1 },
    ]);

    stepN(world, 10);
    expect(selectHud(world)).toMatchObject({ lives: STARTING_LIVES - LIVES_PER_LEAK, leaks: 1 });
  });

  it('costs each enemy its own LeakCost, in fill and lives: 2 for a brute, 1 for a grunt', () => {
    const world = fieldWorld();
    addEnemy(world, LENGTH, 1.5, 2);
    step(world);
    expect(selectHud(world)).toMatchObject({ lives: STARTING_LIVES - 2, leaks: 1, volcano: { fill: 2 } });
    expect(selectEvents(world)).toEqual([expect.objectContaining({ type: 'enemyLeaked', fill: 2 })]);
    addEnemy(world, LENGTH, 1.5, 1);
    step(world);
    expect(selectHud(world)).toMatchObject({ lives: STARTING_LIVES - 3, leaks: 2, volcano: { fill: 3 } });
  });

  it('erupts the volcano at its exit when a leak reaches the threshold, carrying the excess over', () => {
    const world = fieldWorld();
    world.singleton(Volcano).fill = 19;
    const heavy = addEnemy(world, LENGTH, 1.5, 2);
    step(world);
    const exit = exitOf(world, START_LANE_INDEX);
    expect(selectVolcano(world)).toEqual({ crater: null, fill: 1, threshold: 25, eruptions: 1 });
    expect(selectEvents(world)).toEqual([
      { type: 'volcanoErupted', eruption: 1, threshold: 20, ...exit, tick: 1 },
      { type: 'enemyLeaked', entity: heavy, ...exit, assetId: 'enemy.grunt', fill: 2, tick: 1 },
    ]);
  });

  it("leaks at the exit of the enemy's own lane, on any lane: on FIRST_MAP, the crater's rim", () => {
    const world = createWorld({ seed: 1 });
    const lanes = selectMap(world).lanes;
    expect(lanes.length).toBeGreaterThan(1);
    const enemies = lanes.map((_lane, index) => addEnemy(world, Number.MAX_SAFE_INTEGER, 1.5, 1, index));
    step(world);
    const leaks = selectEvents(world).filter((event) => event.type === 'enemyLeaked');
    expect(leaks).toEqual(enemies.map((entity) => expect.objectContaining({ entity })));
    // Each exit is the centre of the ring tile two tiles from the crater's centre tile (30, 30).
    const rim = [
      [28.5, 30.5],
      [30.5, 28.5],
      [32.5, 30.5],
      [30.5, 32.5],
    ];
    for (const [lane, event] of leaks.entries()) {
      expect(event.x).toBeCloseTo(rim[lane]?.[0] ?? Number.NaN, 9);
      expect(event.y).toBeCloseTo(rim[lane]?.[1] ?? Number.NaN, 9);
    }
  });

  it('lets lives go below zero', () => {
    const world = fieldWorld();
    world.singleton(GameState).lives = 0;
    addEnemy(world, LENGTH, 1.5);
    addEnemy(world, LENGTH, 1.5);
    step(world);
    expect(selectHud(world)).toMatchObject({ lives: -2 * LIVES_PER_LEAK, leaks: 2 });
  });

  it('does not count an enemy that died this tick, even at the end of the path: it is a kill', () => {
    const world = fieldWorld();
    const enemy = addEnemy(world, LENGTH - 0.01, 1.5);
    world.singleton(PendingHits).list.push(pendingHit(NO_SOURCE, enemy, 10));

    step(world);

    expect(world.exists(enemy)).toBe(false);
    expect(selectHud(world)).toMatchObject({ lives: STARTING_LIVES, leaks: 0, kills: 1 });
    expect(selectEvents(world).map(({ type }) => type)).toEqual(['enemyHit', 'enemyKilled']);
  });

  it('in a real game, every spawned enemy is counted once (killed, leaked or still on the path), and costs its own lives', () => {
    const world = fieldWorld();
    setupGame(world);
    const costs = new Map<Entity, number>();
    const lanes = new Map<Entity, number>();
    const leakedBy = new Map<string, number>();
    for (let i = 0; i < 10_000; i++) {
      for (const [entity, cost] of world.query(LeakCost)) costs.set(entity, cost.fill);
      for (const [entity, progress] of world.query(PathProgress)) lanes.set(entity, progress.lane);
      step(world);
      for (const event of selectEvents(world)) {
        if (event.type !== 'enemyLeaked') continue;
        expect({ x: event.x, y: event.y }).toEqual(exitOf(world, lanes.get(event.entity) ?? -1));
        const fill = costs.get(event.entity) ?? Number.NaN;
        expect(event.fill).toBe(fill);
        leakedBy.set(`${fill}`, (leakedBy.get(`${fill}`) ?? 0) + 1);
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
    const { fill, eruptions } = selectVolcano(world);
    let filled = fill;
    for (let i = 0; i < eruptions; i++) filled += eruptionThreshold(i);
    expect(filled).toBe(grunts * LIVES_PER_LEAK + brutes * 2);
  });
});

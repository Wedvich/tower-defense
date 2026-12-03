/**
 * The bench's stress scenario: seeded, deterministic, built with the sim's immediate (setup) API.
 * Default from #138: ~200 live enemies, 30 towers, continuous fire.
 *
 * Imports sim internals the way QA's scenario tests do; it's tooling, not game code, and changes nothing in `src/`.
 * Since #285 the old 16×13 field is the start region's core, and the scene sits there.
 */
import { Selectable } from '../../../src/sim/components.ts';
import { ENEMY_TYPES } from '../../../src/sim/config.ts';
import type { GameEvent, Point, World } from '../../../src/sim/index.ts';
import { createWorld, enqueueCommand, selectEvents, selectMap, setupGame, step } from '../../../src/sim/index.ts';
import { GameMap } from '../../../src/sim/singletons.ts';
import { liveLanes } from '../../../src/sim/utils/lane.ts';
import { checkPlacement } from '../../../src/sim/utils/placement.ts';
import { addTowerComponents } from '../../../src/sim/utils/tower.ts';
import { addEnemy, assertFlow, leftField, type Lane, type Scenario } from './scene.ts';

/**
 * The lane enemies walk: the first live one, which on `FIRST_MAP` is the start region's, the one lane the old field had.
 * Goes through the sim's `liveLanes` like `bigmap.ts`, so it doesn't depend on how a lane records its region.
 */
function startLane(world: World): Lane {
  const [index] = liveLanes(world);
  const lane = index === undefined ? undefined : world.singleton(GameMap).lanes[index];
  if (index === undefined || lane === undefined) throw new Error('stress: no lane is live');
  return { index, geometry: lane.geometry };
}

/** Where the old 16×13 field's (0, 0) is: the start region's core. */
function fieldOrigin(world: World): Point {
  const { regions, start } = selectMap(world);
  const region = regions[start];
  if (region === undefined) throw new Error('stress: no start region');
  return region.core;
}

export const STRESS = {
  seed: 1,
  enemies: 200,
  /**
   * Low enough that both the kill path (Death, `enemyKilled`, death effects, retargeting) and the leak path run every
   * second: over the timed ticks 600–1800, 15 gives ~140 kills and ~80 leaks. At 30 nearly every enemy leaks.
   */
  enemyHealth: 15,
  /**
   * Extra towers on top of the starting one at (6, 6): rows 4 and 8 inside the U, and row 6 around the start. In the
   * old field's tiles; `createStressWorld` offsets them by `fieldOrigin`.
   */
  towerTiles: [
    ...[0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((x) => ({ x, y: 4 })),
    ...[0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((x) => ({ x, y: 8 })),
    ...[0, 1, 2, 3, 4, 5, 7, 8, 9].map((x) => ({ x, y: 6 })),
  ],
};

/** Grunts only (the mix before #182), with the stress health. */
const STRESS_ENEMY = { ...ENEMY_TYPES.grunt, health: STRESS.enemyHealth };

/**
 * A fresh stress world: `setupGame`, 29 more built towers (30 in all), and STRESS.enemies enemies spread evenly along
 * the path. The first tower is selected, so render draws its range indicator as in play.
 */
export function createStressWorld(seed: number = STRESS.seed): World {
  const world = createWorld({ seed });
  setupGame(world);
  const origin = fieldOrigin(world);
  for (const { x, y } of STRESS.towerTiles) {
    const tile = { x: origin.x + x, y: origin.y + y };
    const check = checkPlacement(world, tile);
    // `gold` is the build budget, which setup bypasses; anything else means the layout no longer fits the map.
    if (!check.ok && check.reason !== 'gold') throw new Error(`stress tower at ${tile.x},${tile.y}: ${check.reason}`);
    const tower = world.create();
    addTowerComponents((def, data) => world.add(tower, def, data), tile);
    world.add(tower, Selectable, {});
  }
  const lane = startLane(world);
  for (let i = 0; i < STRESS.enemies; i++) addEnemy(world, lane, STRESS_ENEMY, (lane.geometry.length * i) / STRESS.enemies);
  const [first] = world.query(Selectable);
  if (first !== undefined) enqueueCommand(world, { type: 'select', entity: first[0] });
  return world;
}

/** Replaces each enemy killed or leaked in `events` with a new one at the path start, keeping the count steady. */
function topUp(world: World, events: readonly GameEvent[]): number {
  const added = leftField(events);
  const lane = startLane(world);
  for (let i = 0; i < added; i++) addEnemy(world, lane, STRESS_ENEMY, 0);
  return added;
}

/** The stress scenario as `bench.ts` drives it. */
export const stress: Scenario = {
  name: 'stress',
  params: STRESS,
  create: createStressWorld,
  step(world) {
    step(world);
    topUp(world, selectEvents(world));
  },
  topUp,
  assertFlow: (counts) => assertFlow('stress', counts),
};

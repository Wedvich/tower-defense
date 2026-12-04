/**
 * The bench's stress scenario: seeded, deterministic, built with the sim's immediate (setup) API.
 * Default from #138: ~200 live enemies, 30 towers, continuous fire.
 *
 * Imports sim internals the way QA's scenario tests do; it's tooling, not game code, and changes nothing in `src/`.
 * Since #448 the towers stand along the start region's lane, which runs to the crater; before, they filled the old
 * 16×13 field's U.
 */
import { Selectable } from '../../../src/sim/components.ts';
import { ENEMY_TYPES } from '../../../src/sim/config.ts';
import type { GameEvent, World } from '../../../src/sim/index.ts';
import { createWorld, enqueueCommand, selectEvents, setupGame, step } from '../../../src/sim/index.ts';
import { GameMap } from '../../../src/sim/singletons.ts';
import { liveLanes } from '../../../src/sim/utils/lane.ts';
import { addEnemy, addTower, assertFlow, leftField, towerTilesAlong, type Lane, type Scenario } from './scene.ts';

/**
 * The lane enemies walk: the first live one, which on `FIRST_MAP` is the west lane, the only live one until lanes unlock.
 * Goes through the sim's `liveLanes` like `bigmap.ts`, so it doesn't depend on how a lane records its region.
 */
function startLane(world: World): Lane {
  const [index] = liveLanes(world);
  const lane = index === undefined ? undefined : world.singleton(GameMap).lanes[index];
  if (index === undefined || lane === undefined) throw new Error('stress: no lane is live');
  return { index, geometry: lane.geometry };
}

export const STRESS = {
  seed: 1,
  enemies: 200,
  /**
   * Low enough that both the kill path (Death, `enemyKilled`, death effects, retargeting) and the leak path run every
   * second: over the timed ticks 600–1800, 15 gives 102 kills and 94 leaks on the lane to the crater. That is with the
   * towers on the start region's stretch of it, since fog (#455) refuses the locked regions; 160 and 108 before that
   * (#448), ~140 and ~80 on the old U. On the U, at 30 nearly every enemy leaked.
   */
  enemyHealth: 15,
  /** Built towers on top of setup's one, along `startLane` (`towerTilesAlong`): 30 in all. */
  extraTowers: 29,
};

/** Grunts only (the mix before #182), with the stress health. */
const STRESS_ENEMY = { ...ENEMY_TYPES.grunt, health: STRESS.enemyHealth };

/**
 * A fresh stress world: `setupGame`, STRESS.extraTowers more built towers along the lane, and STRESS.enemies enemies
 * spread evenly along it. The first tower is selected, so render draws its range indicator as in play.
 */
export function createStressWorld(seed: number = STRESS.seed): World {
  const world = createWorld({ seed });
  setupGame(world);
  const lane = startLane(world);
  for (const tile of towerTilesAlong(world, lane, STRESS.extraTowers, 'stress')) addTower(world, tile);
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

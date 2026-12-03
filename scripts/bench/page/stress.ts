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
import type { GameEvent, Point, World } from '../../../src/sim/index.ts';
import { createWorld, enqueueCommand, selectEvents, setupGame, step } from '../../../src/sim/index.ts';
import { GameMap } from '../../../src/sim/singletons.ts';
import { liveLanes } from '../../../src/sim/utils/lane.ts';
import { pathTiles } from '../../../src/sim/utils/path.ts';
import { checkPlacement } from '../../../src/sim/utils/placement.ts';
import { addTowerComponents } from '../../../src/sim/utils/tower.ts';
import { addEnemy, assertFlow, leftField, type Lane, type Scenario } from './scene.ts';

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
   * second: over the timed ticks 600–1800, 15 gives 160 kills and 108 leaks on the lane to the crater (#448; ~140 and
   * ~80 on the old U). On the U, at 30 nearly every enemy leaked.
   */
  enemyHealth: 15,
  /** Built towers on top of setup's one: 30 in all. */
  extraTowers: 29,
  /**
   * How far from `startLane` a tower may stand, as the squared distance between tile centres to its nearest lane
   * tile: 1 or 2 is the ring around the lane, 4 and 5 the ring outside it. Both rings are in range of the lane.
   */
  towerReach: 5,
};

/**
 * Where the extra towers go: the buildable tiles within `STRESS.towerReach` of `lane`, ordered along it, then
 * `STRESS.extraTowers` of them picked evenly along that order, so fire covers the whole lane as the old U field's rows
 * did. Derived from the lane rather than listed (#448), so the scene follows the map while its layout still changes.
 * Other lanes and the crater refuse placement (`path`, `crater`) and drop out like trees and deposits.
 */
function towerTiles(world: World, lane: Lane): Point[] {
  const map = world.singleton(GameMap);
  const laneTiles = pathTiles(lane.geometry.waypoints);
  const near: { tile: Point; along: number }[] = [];
  for (let y = 0; y < map.height; y++) {
    for (let x = 0; x < map.width; x++) {
      let along = -1;
      let nearest = Infinity;
      for (const [i, t] of laneTiles.entries()) {
        const d = (t.x - x) ** 2 + (t.y - y) ** 2;
        if (d < nearest) [nearest, along] = [d, i];
      }
      if (nearest === 0 || nearest > STRESS.towerReach) continue;
      const check = checkPlacement(world, { x, y });
      // `gold` is the build budget, which setup bypasses.
      if (!check.ok && check.reason !== 'gold') continue;
      near.push({ tile: { x, y }, along });
    }
  }
  near.sort((a, b) => a.along - b.along || a.tile.y - b.tile.y || a.tile.x - b.tile.x);
  if (near.length < STRESS.extraTowers) throw new Error(`stress: only ${near.length} of ${STRESS.extraTowers} tower tiles fit by the lane`);
  const picked: Point[] = [];
  for (let i = 0; i < STRESS.extraTowers; i++) {
    const entry = near[Math.floor((i * near.length) / STRESS.extraTowers)];
    if (entry !== undefined) picked.push(entry.tile);
  }
  return picked;
}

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
  for (const tile of towerTiles(world, lane)) {
    const tower = world.create();
    addTowerComponents((def, data) => world.add(tower, def, data), tile);
    world.add(tower, Selectable, {});
  }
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

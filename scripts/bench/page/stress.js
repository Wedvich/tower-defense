/**
 * The bench's stress scenario: seeded, deterministic, built with the sim's immediate (setup) API.
 * Default from #138: ~200 live enemies, 30 towers, continuous fire.
 *
 * Imports sim internals the way QA's scenario tests do; it's tooling, not game code, and changes nothing in `src/`.
 * It only uses APIs that #136 (path geometry) leaves alone, so the same bench runs on both.
 */
import { Enemy, Facing, Health, PathProgress, Position, PreviousFacing, PreviousPosition, Renderable, Selectable, Speed } from '../../../src/sim/components.ts';
import { ENEMY_SPEED, PATH_WAYPOINTS } from '../../../src/sim/config.ts';
import { createWorld, enqueueCommand, selectEvents, setupGame, step } from '../../../src/sim/index.ts';
import { pathLength } from '../../../src/sim/utils/path.ts';
import { checkPlacement } from '../../../src/sim/utils/placement.ts';
import { addTowerComponents } from '../../../src/sim/utils/tower.ts';

export const STRESS = {
  seed: 1,
  enemies: 200,
  /**
   * Low enough that both the kill path (Death, `enemyKilled`, death effects, retargeting) and the leak path run every
   * second: over the timed ticks 600–1800, 15 gives ~140 kills and ~80 leaks. At 30 nearly every enemy leaks.
   */
  enemyHealth: 15,
  /** Extra towers on top of the starting one at (6, 6): rows 4 and 8 inside the U, and row 6 around the start. */
  towerTiles: [
    ...[0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((x) => ({ x, y: 4 })),
    ...[0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((x) => ({ x, y: 8 })),
    ...[0, 1, 2, 3, 4, 5, 7, 8, 9].map((x) => ({ x, y: 6 })),
  ],
};

/** Adds an enemy `distance` tiles along the path, with the components `Spawn` gives one. */
function addEnemy(world, distance) {
  const start = PATH_WAYPOINTS[0];
  const entity = world.create();
  world.add(entity, Enemy, {});
  // PathMovement places it on the path in its first tick; until then it stands at the path start.
  world.add(entity, Position, { x: start.x, y: start.y });
  world.add(entity, PreviousPosition, { x: start.x, y: start.y });
  world.add(entity, Facing, { angle: 0 });
  world.add(entity, PreviousFacing, { angle: 0 });
  world.add(entity, Health, { current: STRESS.enemyHealth, max: STRESS.enemyHealth });
  world.add(entity, PathProgress, { distance });
  world.add(entity, Speed, { tilesPerSecond: ENEMY_SPEED });
  world.add(entity, Renderable, { assetId: 'enemy.grunt' });
  return entity;
}

/**
 * A fresh stress world: `setupGame`, 29 more built towers (30 in all), and STRESS.enemies enemies spread evenly along
 * the path. The first tower is selected, so render draws its range indicator as in play.
 */
export function createStressWorld(seed = STRESS.seed) {
  const world = createWorld({ seed });
  setupGame(world);
  for (const tile of STRESS.towerTiles) {
    const check = checkPlacement(world, tile);
    // `limit` is the build budget, which setup bypasses; anything else means the layout no longer fits the map.
    if (!check.ok && check.reason !== 'limit') throw new Error(`stress tower at ${tile.x},${tile.y}: ${check.reason}`);
    const tower = world.create();
    addTowerComponents((def, data) => world.add(tower, def, data), tile);
    world.add(tower, Selectable, {});
  }
  const length = pathLength(PATH_WAYPOINTS);
  for (let i = 0; i < STRESS.enemies; i++) addEnemy(world, (length * i) / STRESS.enemies);
  const [first] = world.query(Selectable);
  if (first !== undefined) enqueueCommand(world, { type: 'select', entity: first[0] });
  return world;
}

/** Replaces each enemy killed or leaked in `events` with a new one at the path start, keeping the count steady. */
export function topUp(world, events) {
  let added = 0;
  for (const event of events) {
    if (event.type !== 'enemyKilled' && event.type !== 'enemyLeaked') continue;
    addEnemy(world, 0);
    added++;
  }
  return added;
}

/** One step plus top-up: the unit the sim bench times. */
export function stressStep(world) {
  step(world);
  topUp(world, selectEvents(world));
}

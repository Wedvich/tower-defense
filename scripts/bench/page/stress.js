/**
 * The bench's stress scenario: seeded, deterministic, built with the sim's immediate (setup) API.
 * Default from #138: ~200 live enemies, 30 towers, continuous fire.
 *
 * Imports sim internals the way QA's scenario tests do; it's tooling, not game code, and changes nothing in `src/`.
 * It only uses APIs that #136 (path geometry) leaves alone, so the same bench runs on both. #285 replaced the `Path`
 * singleton with `GameMap` and moved the old 16×13 field into the start region's core; `startLane` and `fieldOrigin`
 * read whichever the `src/` under test has, so `--base` runs across that change too.
 */
import { Selectable } from '../../../src/sim/components.ts';
import { ENEMY_TYPES } from '../../../src/sim/config.ts';
import * as sim from '../../../src/sim/index.ts';
import * as singletons from '../../../src/sim/singletons.ts';
import { addEnemyComponents } from '../../../src/sim/utils/enemy.ts';
import { checkPlacement } from '../../../src/sim/utils/placement.ts';
import { addTowerComponents } from '../../../src/sim/utils/tower.ts';

const { createWorld, enqueueCommand, selectEvents, setupGame, step } = sim;

/**
 * The index of the lane enemies walk: the start region's first since #336 put lanes in the other regions, the map's
 * first before it. Undefined before #285, when there was only the `Path` singleton.
 */
function startLaneIndex(world) {
  if (singletons.GameMap === undefined) return undefined;
  const { lanes, start } = world.singleton(singletons.GameMap);
  return lanes.findIndex(({ region }) => region === start);
}

/** The lane enemies walk: `GameMap`'s start lane since #285, the `Path` singleton before. */
function startLane(world) {
  const index = startLaneIndex(world);
  return index === undefined ? world.singleton(singletons.Path) : world.singleton(singletons.GameMap).lanes[index].geometry;
}

/** Where the old 16×13 field's (0, 0) is: the start region's core since #285, the map's corner before. */
function fieldOrigin(world) {
  if (sim.selectMap === undefined) return { x: 0, y: 0 };
  const { regions, start } = sim.selectMap(world);
  return regions[start].core;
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
 * Adds an enemy `distance` tiles along the path with the sim's own builder, so it gets every component `Spawn` gives
 * one (#218: a hand-built enemy without `LeakCost` never leaked).
 */
function addEnemy(world, distance) {
  const entity = world.create();
  const add = (def, data) => world.add(entity, def, data);
  // Since #336 the builder takes the world and a lane index and samples the lane itself; before, it took the geometry.
  if (addEnemyComponents.length === 5) addEnemyComponents(add, world, startLaneIndex(world), STRESS_ENEMY, distance);
  else addEnemyComponents(add, startLane(world), STRESS_ENEMY, distance);
  return entity;
}

/**
 * Smallest share of the enemies leaving the field that each way out (kill, leak) must take. The scene runs ~70/30;
 * with the leak path broken (#218) it read 165 kills to 1 leak, the one from an enemy `Spawn` built itself, so a plain
 * "above zero" check would have passed it.
 */
const MIN_SHARE = 0.1;

/**
 * Throws unless both ways an enemy leaves the field ran during a timed span. If either stops (an enemy built without a
 * component its system needs, #218), enemies pile up, `topUp` stops replacing them and the bench times a different
 * scene without any other sign.
 */
export function assertStressFlow({ kills, leaks }) {
  const floor = MIN_SHARE * (kills + leaks);
  if (kills > 0 && leaks > 0 && kills >= floor && leaks >= floor) return;
  throw new Error(`stress scene broken: ${kills} kills and ${leaks} leaks in the timed ticks; each must be at least ${MIN_SHARE * 100}% of both (#218)`);
}

/**
 * A fresh stress world: `setupGame`, 29 more built towers (30 in all), and STRESS.enemies enemies spread evenly along
 * the path. The first tower is selected, so render draws its range indicator as in play.
 */
export function createStressWorld(seed = STRESS.seed) {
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
  const { length } = startLane(world);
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

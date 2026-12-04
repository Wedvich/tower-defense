/**
 * The bench's big-map scenario (#331, design #262 §9): `FIRST_MAP` with 400 enemies and 60 towers, the "before" every
 * big-map step (camera, terrain, minimap, lanes, fog) is measured against. Seeded and deterministic like `stress.ts`,
 * and like it imports sim internals the way `tests/sim/` does and changes nothing in `src/`.
 *
 * - Map: `setupGame`'s map, which is `FIRST_MAP` since #285, with every region unlocked (§9's worst case): a new game
 *   locks all but the start region (#455), whose fog would keep towers from building or shooting outside it.
 * - Lanes: all four live (#454, §9's worst case): the spawner starts at the wave the last lane opens in (#450).
 *   Enemies go round-robin over the live lanes.
 * - Towers: setup's one plus 59 split evenly over the live lanes, each lane's spread along it within reach
 *   (`towerTilesAlong`), so every lane both kills and leaks and all towers fire.
 */
import { Selectable } from '../../../src/sim/components.ts';
import { ENEMY_TYPES } from '../../../src/sim/config.ts';
import type { GameEvent, World } from '../../../src/sim/index.ts';
import { createWorld, enqueueCommand, selectEvents, setupGame, step } from '../../../src/sim/index.ts';
import { GameMap } from '../../../src/sim/singletons.ts';
import { liveLanes as liveLaneIndexes } from '../../../src/sim/utils/lane.ts';
import type { PathGeometry } from '../../../src/sim/utils/path.ts';
import { makeEveryLaneLive } from './lane-schedule.ts';
import { unlockEveryRegion } from './regions.ts';
import { addEnemy, addTower, assertFlow, leftField, towerTilesAlong, type Lane, type Scenario } from './scene.ts';

export const BIGMAP = {
  seed: 1,
  /** 2× stress (§9). */
  enemies: 400,
  /** 2× stress, setup's tower included (§9). */
  towers: 60,
  /**
   * Stress's 15, so both the kill and the leak path run all the time. Health goes in whole hits: on the U, 18 already
   * halved the kills and 30 left almost none. With every lane live (#454), 15 gives seed 1 311 kills and 258 leaks over
   * the timed ticks, each lane at least 63 kills and 44 leaks; 16 gives 125 and 374.
   */
  enemyHealth: 15,
  /**
   * Tiles per second, over a grunt's 1.5: the lanes to the crater are 30–40 tiles of towers, so at 1.5 too few grunts
   * get through in the timed ticks 600–1800 to load the leak path: with every lane live, 369 kills and 81 leaks, 7 of
   * them on the south lane (#454).
   */
  enemySpeed: 2,
};

const BIGMAP_ENEMY = { ...ENEMY_TYPES.grunt, health: BIGMAP.enemyHealth, tilesPerSecond: BIGMAP.enemySpeed };

/** The lanes enemies walk: the sim's own live lanes, so this follows `Spawn`. */
function liveLanes(world: World): Lane[] {
  const { lanes } = world.singleton(GameMap);
  return liveLaneIndexes(world).map((index) => {
    const lane = lanes[index];
    if (lane === undefined) throw new Error(`bigmap: live lane ${index} is not on the map`);
    return { index, geometry: lane.geometry };
  });
}

/** Enemies added so far per world, so top-up keeps going round the lanes where the last call stopped. */
const addedPerWorld = new WeakMap<World, number>();

/** Adds the next enemy round-robin over `lanes`, `distanceOf(lane, k)` tiles along, `k` counting that lane's enemies. */
function addNext(world: World, lanes: readonly Lane[], distanceOf: (lane: PathGeometry, k: number) => number): void {
  const n = addedPerWorld.get(world) ?? 0;
  const lane = lanes[n % lanes.length];
  if (lane === undefined) throw new Error('bigmap: no lane is live');
  addEnemy(world, lane, BIGMAP_ENEMY, distanceOf(lane.geometry, Math.floor(n / lanes.length)));
  addedPerWorld.set(world, n + 1);
}

/**
 * A fresh big-map world: `setupGame` with every region unlocked and every lane live, BIGMAP.towers towers along the
 * lanes, and BIGMAP.enemies enemies spread evenly over them. The first tower is selected, as in `stress.ts`.
 */
export function createBigmapWorld(seed: number = BIGMAP.seed): World {
  const world = createWorld({ seed });
  setupGame(world);
  unlockEveryRegion(world);
  makeEveryLaneLive(world);
  const lanes = liveLanes(world);
  if (lanes.length === 0) throw new Error('bigmap: no lane is live');
  // Setup's tower is the first; the rest split as evenly as they go over the lanes, in lane order.
  const extra = BIGMAP.towers - 1;
  for (const [i, lane] of lanes.entries()) {
    const count = Math.floor(((i + 1) * extra) / lanes.length) - Math.floor((i * extra) / lanes.length);
    for (const tile of towerTilesAlong(world, lane, count, 'bigmap')) addTower(world, tile);
  }
  const perLane = Math.ceil(BIGMAP.enemies / lanes.length);
  for (let i = 0; i < BIGMAP.enemies; i++) addNext(world, lanes, (lane, k) => (lane.length * k) / perLane);
  const [first] = world.query(Selectable);
  if (first !== undefined) enqueueCommand(world, { type: 'select', entity: first[0] });
  return world;
}

/** Replaces each enemy killed or leaked in `events` with a new one at a lane start, round-robin over the lanes. */
function topUp(world: World, events: readonly GameEvent[]): number {
  const added = leftField(events);
  const lanes = liveLanes(world);
  for (let i = 0; i < added; i++) addNext(world, lanes, () => 0);
  return added;
}

/** The big-map scenario as `bench.ts` drives it. */
export const bigmap: Scenario = {
  name: 'bigmap',
  params: BIGMAP,
  create: createBigmapWorld,
  step(world) {
    step(world);
    topUp(world, selectEvents(world));
  },
  topUp,
  assertFlow: (counts) => assertFlow('bigmap', counts),
};

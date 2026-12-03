/**
 * The bench's big-map scenario (#331, design #262 §9): `FIRST_MAP` with 400 enemies and 60 towers, the "before" every
 * big-map step (camera, terrain, minimap, lanes, fog) is measured against. Seeded and deterministic like `stress.ts`,
 * and like it imports sim internals the way `tests/sim/` does and changes nothing in `src/`.
 *
 * - Map: `setupGame`'s map, which is `FIRST_MAP` since #285, with every region unlocked (§9's worst case): a new game
 *   locks all but the start region (#455), whose fog would keep towers from building or shooting outside it.
 * - Lanes: the live ones, by the wave schedule (#450). Enemies go round-robin over them, so the scenario keeps its
 *   shape when more lanes go live.
 * - Towers: setup's one plus 59, on the buildable tiles nearest a live lane, so all of them fire.
 */
import { Selectable } from '../../../src/sim/components.ts';
import { ENEMY_TYPES } from '../../../src/sim/config.ts';
import { isBuildable, isLaneTile } from '../../../src/sim/map/query.ts';
import type { GameEvent, Point, World } from '../../../src/sim/index.ts';
import { createWorld, enqueueCommand, selectEvents, setupGame, step } from '../../../src/sim/index.ts';
import { GameMap, Regions } from '../../../src/sim/singletons.ts';
import { liveLanes as liveLaneIndexes } from '../../../src/sim/utils/lane.ts';
import { pathTiles, type PathGeometry } from '../../../src/sim/utils/path.ts';
import { checkPlacement } from '../../../src/sim/utils/placement.ts';
import { addTowerComponents } from '../../../src/sim/utils/tower.ts';
import { addEnemy, assertFlow, leftField, type Lane, type Scenario } from './scene.ts';

export const BIGMAP = {
  seed: 1,
  /** 2× stress (§9). */
  enemies: 400,
  /** 2× stress, setup's tower included (§9). */
  towers: 60,
  /**
   * Stress's 15, so both the kill and the leak path run all the time. Health goes in whole hits: on the U, 18 already
   * halved the kills and 30 left almost none; on the lanes to the crater (#448), 15 kills 407 and leaks 108 of seed 1's
   * grunts over the timed ticks, and 16 to 20 kill 189 and leak 232.
   */
  enemyHealth: 15,
  /**
   * Tiles per second, over a grunt's 1.5: the west lane to the crater is 33 tiles of towers, so at 1.5 too few grunts get
   * through it in the timed ticks 600–1800 to load the leak path. At 2 seed 1 gives 318 kills and 293 leaks (#448).
   */
  enemySpeed: 2,
};

const BIGMAP_ENEMY = { ...ENEMY_TYPES.grunt, health: BIGMAP.enemyHealth, tilesPerSecond: BIGMAP.enemySpeed };

/** The lanes enemies walk: the sim's own live lanes, so this follows `Spawn` when regions unlock. */
function liveLanes(world: World): Lane[] {
  const { lanes } = world.singleton(GameMap);
  return liveLaneIndexes(world).map((index) => {
    const lane = lanes[index];
    if (lane === undefined) throw new Error(`bigmap: live lane ${index} is not on the map`);
    return { index, geometry: lane.geometry };
  });
}

/**
 * Every buildable, non-lane tile, nearest a live lane first (squared distance between tile centres, ties north then
 * west first), so the order is fixed by the map alone.
 */
function tilesNearLanes(world: World, lanes: readonly Lane[]): Point[] {
  const map = world.singleton(GameMap);
  const laneTiles = lanes.flatMap((lane) => pathTiles(lane.geometry.waypoints));
  const tiles: { tile: Point; nearest: number }[] = [];
  for (let y = 0; y < map.height; y++) {
    for (let x = 0; x < map.width; x++) {
      const tile = { x, y };
      if (!isBuildable(map, tile) || isLaneTile(map, tile)) continue;
      let nearest = Infinity;
      for (const lane of laneTiles) nearest = Math.min(nearest, (lane.x - x) ** 2 + (lane.y - y) ** 2);
      tiles.push({ tile, nearest });
    }
  }
  tiles.sort((a, b) => a.nearest - b.nearest || a.tile.y - b.tile.y || a.tile.x - b.tile.x);
  return tiles.map(({ tile }) => tile);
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
 * A fresh big-map world: `setupGame`, towers up to BIGMAP.towers on the tiles nearest the live lanes, and
 * BIGMAP.enemies enemies spread evenly over the lanes. The first tower is selected, as in `stress.ts`.
 */
export function createBigmapWorld(seed: number = BIGMAP.seed): World {
  const world = createWorld({ seed });
  setupGame(world);
  world.singleton(Regions).unlocked.fill(true);
  const lanes = liveLanes(world);
  if (lanes.length === 0) throw new Error('bigmap: no lane is live');
  let towers = 1;
  for (const tile of tilesNearLanes(world, lanes)) {
    if (towers >= BIGMAP.towers) break;
    const check = checkPlacement(world, tile);
    // `gold` is the build budget, which setup bypasses; the other refusals here are setup's tower and the deposits.
    if (!check.ok && check.reason !== 'gold') continue;
    const tower = world.create();
    addTowerComponents((def, data) => world.add(tower, def, data), tile);
    world.add(tower, Selectable, {});
    towers++;
  }
  if (towers < BIGMAP.towers) throw new Error(`bigmap: only ${towers} of ${BIGMAP.towers} towers fit`);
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

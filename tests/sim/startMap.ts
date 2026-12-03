import type { GameMapData } from '../../src/sim/map/build.ts';
import { GameMap, Regions } from '../../src/sim/singletons.ts';
import { selectMap, type LaneView, type MapRegion, type MapView, type Point, type World, type WorldReader } from '../../src/sim/index.ts';

// Tiles in scenarios are offsets into the start region, read from the world's map, so a scenario keeps meaning the
// same place when the map around the start region changes. They are the region-local tiles `FIRST_MAP` writes the
// start region's deposit and the starting tower in: the crater's centre is (10, 10), the west lane comes in along row
// 13, kinks north round the starting tower at (3, 12) and east along row 9, and ends on the ring at (8, 10) (#448).

/** The start region's core in `world`, which the default camera frames. */
export function startCore(world: WorldReader): MapRegion {
  return startRegion(world).core;
}

function startRegion(world: WorldReader): MapView['regions'][number] {
  const map = selectMap(world);
  const region = map.regions[map.start];
  if (region === undefined) throw new Error(`map has no start region ${map.start}`);
  return region;
}

/** Start-region tile `offset`, in world tiles: an offset from the start region's north-west tile. */
export function field(world: WorldReader, offset: Point): Point {
  const region = startRegion(world);
  return { x: region.x + offset.x, y: region.y + offset.y };
}

/** The lane enemies walk today: the map's first, `lanes[0]`. The others stay dormant until the lane schedule opens them. */
export function startLane(world: WorldReader): LaneView {
  const lane = selectMap(world).lanes[0];
  if (lane === undefined) throw new Error('map has no lanes');
  return lane;
}

/** Every deposit on the map, in world tiles; `setupGame` creates one entity for each. */
export function mapDeposits(world: WorldReader): GameMapData['deposits'] {
  return world.singleton(GameMap).deposits;
}

/**
 * Unlocks every region of `world`'s map, paying nothing and emitting no event, for a scenario that builds or fights
 * outside the start region and isn't about unlocking (#455). A game unlocks only through `unlockRegion`.
 */
export function unlockAll(world: World): void {
  const regions = world.singleton(Regions);
  regions.unlocked = regions.unlocked.map(() => true);
}

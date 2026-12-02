import type { GameMapData } from '../../src/sim/map/build.ts';
import { GameMap } from '../../src/sim/singletons.ts';
import { selectMap, type LaneView, type MapRegion, type Point, type WorldReader } from '../../src/sim/index.ts';

// Tiles in scenarios are offsets into the start region's core, read from the world's map, so a scenario keeps meaning
// the same place when the map around the core changes. Offsets are tiles of the 16×13 field the game had before the
// big map (#285); that field now sits at the core's north-west corner.

/** The start region's lane core in `world`: the old field, now at its north-west corner. */
export function startCore(world: WorldReader): MapRegion {
  const map = selectMap(world);
  const region = map.regions[map.start];
  if (region === undefined) throw new Error(`map has no start region ${map.start}`);
  return region.core;
}

/** Tile `offset` of the old field, in world tiles: an offset from the start core's north-west tile. */
export function field(world: WorldReader, offset: Point): Point {
  const core = startCore(world);
  return { x: core.x + offset.x, y: core.y + offset.y };
}

/** The lane enemies walk today: the start region's first. The other regions' lanes stay dormant until unlocked. */
export function startLane(world: WorldReader): LaneView {
  const map = selectMap(world);
  const lane = map.lanes.find(({ region }) => region === map.start);
  if (lane === undefined) throw new Error('map has no lane in its start region');
  return lane;
}

/** Every deposit on the map, in world tiles; `setupGame` creates one entity for each. */
export function mapDeposits(world: WorldReader): GameMapData['deposits'] {
  return world.singleton(GameMap).deposits;
}

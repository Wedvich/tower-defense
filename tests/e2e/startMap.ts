import { defaultView, type CameraView } from '../../src/cameraHolder.ts';
import { createWorld, selectMap, type MapView, type Point } from '../../src/sim/index.ts';
import { field as fieldOf, mapDeposits, startCore } from '../sim/startMap.ts';

// The game's map, read from a world built here: every world has the same map whatever its seed, so these are the
// page's tiles too. Tiles in specs are offsets on the 16×13 field the game had before the big map (#285), which now
// sits at the start core's north-west corner.
const MAP_WORLD = createWorld({ seed: 1 });

/** Point `offset` of the old field, in world tiles. */
export function field(offset: Point): Point {
  return fieldOf(MAP_WORLD, offset);
}

/** The whole map: its size bounds the camera's centre. */
export const MAP: MapView = selectMap(MAP_WORLD);

/** The view a game opens in, and the one Home returns to. */
export const START_VIEW: CameraView = defaultView(MAP_WORLD);

/** The start region's lane core, which the default camera frames. */
export const START_CORE = startCore(MAP_WORLD);

/** The first gold deposit's tile, in world tiles. */
export const GOLD_DEPOSIT_TILE: Point = goldDepositTile();

function goldDepositTile(): Point {
  const deposit = mapDeposits(MAP_WORLD).find(({ resource }) => resource === 'gold');
  if (deposit === undefined) throw new Error('map has no gold deposit');
  return deposit.tile;
}

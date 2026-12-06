import { defaultView, type CameraView } from '../../src/cameraHolder.ts';
import { createWorld, selectMap, type MapView, type Point } from '../../src/sim/index.ts';
import { field as fieldOf, mapDeposits, startCore } from '../sim/startMap.ts';

// The game's map, read from a world built here: every world has the same map whatever its seed, so these are the
// page's tiles too. Tiles in specs are start-region-local, as in `tests/sim/startMap.ts`.
const MAP_WORLD = createWorld({ seed: 1 });

/** Start-region point `offset`, in world tiles. */
export function field(offset: Point): Point {
  return fieldOf(MAP_WORLD, offset);
}

/** The whole map: its size bounds the camera's centre. */
export const MAP: MapView = selectMap(MAP_WORLD);

/** The view a game opens in, and the one Home returns to. */
export const START_VIEW: CameraView = defaultView(MAP_WORLD);

/** The start region's core, which the default camera frames. */
export const START_CORE = startCore(MAP_WORLD);

/** The start region's gold deposit's tile, in world tiles: the only one a new game can mine. */
export const GOLD_DEPOSIT_TILE: Point = goldDepositTile();

function goldDepositTile(): Point {
  const deposit = mapDeposits(MAP_WORLD).find(({ resource, region }) => resource === 'gold' && region === MAP.start);
  if (deposit === undefined) throw new Error('the start region has no gold deposit');
  return deposit.tile;
}

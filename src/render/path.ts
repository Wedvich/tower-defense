import { Group } from 'three';
import type { Point } from '../sim/index.ts';
import { toScene } from './coords.ts';
import { createModel } from './models/index.ts';

export const PATH_TILE_ASSET = 'terrain.path';

/** One `terrain.path` model per tile, centred on the tile. */
export function createPathTiles(tiles: readonly Point[]): Group {
  const group = new Group();
  group.name = 'path';
  for (const tile of tiles) {
    const object = createModel(PATH_TILE_ASSET);
    toScene(tile.x + 0.5, tile.y + 0.5, 0, object.position);
    group.add(object);
  }
  return group;
}

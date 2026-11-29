import { Mesh, PlaneGeometry } from 'three';
import { MATERIALS } from './palette.ts';

/** Above the grid lines (0.002) so they don't show through; low enough to read as flat. */
export const PATH_ELEVATION = 0.01;

// Exactly 1×1 with one shared flat material, so neighbouring tiles join without seams.
const tileGeometry = new PlaneGeometry(1, 1).rotateX(-Math.PI / 2).translate(0, PATH_ELEVATION, 0);

/** `terrain.path`: one flat dirt tile. */
export function createPathTile(): Mesh {
  const tile = new Mesh(tileGeometry, MATERIALS.path);
  tile.name = 'terrain.path';
  tile.receiveShadow = true;
  return tile;
}

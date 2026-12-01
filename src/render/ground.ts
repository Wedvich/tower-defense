import {
  BufferAttribute,
  BufferGeometry,
  Color,
  Float32BufferAttribute,
  Group,
  LineBasicMaterial,
  LineSegments,
  Material,
  Mesh,
  MeshStandardMaterial,
  Vector3,
} from 'three';
import type { MapView } from '../sim/index.ts';
import { toScene } from './coords.ts';
import { TERRAIN_LOOK } from './models/terrain.ts';

/** Keeps grid lines above the ground to avoid z-fighting. */
const GRID_LIFT = 0.002;

/**
 * The whole map's ground as one mesh, one flat colour per tile by terrain kind from `TERRAIN_LOOK`, with a line grid
 * over it. A stand-in until the terrain chunks (#262 §6) replace it; built once per world.
 */
export function createGround(map: MapView): Group {
  const group = new Group();
  group.name = 'ground';
  group.add(createTiles(map), createGrid(map));
  return group;
}

/** Frees the GPU buffers of a group `createGround` made. */
export function disposeGround(group: Group): void {
  group.traverse((object) => {
    if (!(object instanceof Mesh || object instanceof LineSegments)) return;
    object.geometry.dispose();
    if (object.material instanceof Material) object.material.dispose();
  });
}

/** Two triangles per tile, wound counter-clockwise seen from above so their fronts face up. */
const TILE_CORNERS = [[0, 0], [0, 1], [1, 1], [0, 0], [1, 1], [1, 0]] as const;

function createTiles({ width, height, terrain }: MapView): Mesh {
  // Written in place: the map has thousands of tiles, and this runs for every world.
  const positions = new Float32Array(width * height * TILE_CORNERS.length * 3);
  const colors = new Float32Array(positions.length);
  const corner = new Vector3();
  const color = new Color();
  let i = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      color.setHex(TERRAIN_LOOK.ground[terrain[y * width + x] ?? 'grass']);
      for (const [dx, dy] of TILE_CORNERS) {
        toScene(x + dx, y + dy, 0, corner).toArray(positions, i);
        color.toArray(colors, i);
        i += 3;
      }
    }
  }
  const geometry = new BufferGeometry()
    .setAttribute('position', new BufferAttribute(positions, 3))
    .setAttribute('color', new BufferAttribute(colors, 3));
  geometry.computeVertexNormals();
  const mesh = new Mesh(geometry, new MeshStandardMaterial({ vertexColors: true }));
  mesh.name = 'ground.tiles';
  mesh.receiveShadow = true;
  return mesh;
}

/** One line per tile edge across the whole map; GridHelper is square-only. */
function createGrid({ width, height }: MapView): LineSegments {
  const points: number[] = [];
  const edge = new Vector3();
  const pushLine = (x1: number, y1: number, x2: number, y2: number): void => {
    points.push(...toScene(x1, y1, GRID_LIFT, edge).toArray(), ...toScene(x2, y2, GRID_LIFT, edge).toArray());
  };
  for (let x = 0; x <= width; x++) pushLine(x, 0, x, height);
  for (let y = 0; y <= height; y++) pushLine(0, y, width, y);
  const grid = new LineSegments(
    new BufferGeometry().setAttribute('position', new Float32BufferAttribute(points, 3)),
    new LineBasicMaterial({ color: TERRAIN_LOOK.grid.color, transparent: true, opacity: TERRAIN_LOOK.grid.opacity }),
  );
  grid.name = 'ground.grid';
  return grid;
}

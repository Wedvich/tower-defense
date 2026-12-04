import { REGION_SIZE, type Point, type ResourceType } from '../config.ts';
import { buildPath, pathTiles, type PathGeometry } from '../utils/path.ts';
import { terrainIndexOf } from './terrain.ts';
import type { MapDef } from './types.ts';

/** A region's square of tiles: `x, y` is its north-west tile, in world tiles. */
export type MapRegion = { readonly x: number; readonly y: number; readonly size: number };

/** A lane in world tiles. It belongs to the map: no region owns it, and it may cross several. */
export type MapLane = { readonly geometry: PathGeometry };

/** A deposit in world tiles, and the region that lists it. */
export type MapDeposit = { readonly resource: ResourceType; readonly tile: Point; readonly region: number };

/**
 * A built map, in world tiles from the map's north-west corner. Plain arrays and numbers; never changed after it's
 * built. Per-tile arrays are row-major: tile `(x, y)` is at `y * width + x`.
 */
export type GameMapData = {
  readonly width: number;
  readonly height: number;
  /** Per tile, its kind's index in `TERRAIN_KINDS`. */
  readonly terrain: readonly number[];
  /** Row-major over the `MapDef`'s grid, so a region's index is stable. */
  readonly regions: readonly MapRegion[];
  /** The start region's index into `regions`. */
  readonly start: number;
  /** The map's lanes, in `MapDef` order, which is the order they open. */
  readonly lanes: readonly MapLane[];
  /** Per tile, whether any lane covers it. */
  readonly laneTile: readonly boolean[];
  /** Every region's deposits, in region-index order, then in the order its `RegionDef` lists them. */
  readonly deposits: readonly MapDeposit[];
  /** The crater footprint's centre point, half a tile past `MapDef.crater`'s tile; null on a map without one. */
  readonly crater: Point | null;
};

/**
 * Builds the world-coordinate map from `def`. Pure: no world, no `Rng`, no config beyond `REGION_SIZE`, so a generated
 * `MapDef` goes through it as well as a hand-written one. Throws on a ragged region grid or one with a hole, a region
 * of the wrong size, an unknown terrain char, a start outside the grid or a crater off the map.
 */
export function buildMap(def: MapDef): GameMapData {
  const rows = def.regions.length;
  const columns = def.regions[0]?.length ?? 0;
  if (rows === 0 || columns === 0) throw new Error('buildMap: the map has no regions');
  const width = columns * REGION_SIZE;
  const height = rows * REGION_SIZE;
  const terrain = new Array<number>(width * height).fill(0);
  const regions: MapRegion[] = [];
  const deposits: MapDeposit[] = [];
  const offset = (origin: MapRegion, { x, y }: Point): Point => ({ x: origin.x + x, y: origin.y + y });

  for (let ry = 0; ry < rows; ry++) {
    const row = def.regions[ry] ?? [];
    if (row.length !== columns) throw new Error(`buildMap: region row ${ry} has ${row.length} regions, not ${columns}`);
    for (let rx = 0; rx < columns; rx++) {
      const region = row[rx];
      if (region === undefined) throw new Error(`buildMap: region (${rx}, ${ry}) is missing`);
      const origin: MapRegion = { x: rx * REGION_SIZE, y: ry * REGION_SIZE, size: REGION_SIZE };
      const index = regions.push(origin) - 1;
      readTerrain(region.terrain, `region (${rx}, ${ry})`, (x, y, kind) => {
        terrain[(origin.y + y) * width + origin.x + x] = kind;
      });
      for (const { resource, tile } of region.deposits) deposits.push({ resource, tile: offset(origin, tile), region: index });
    }
  }

  const { x: sx, y: sy } = def.start;
  if (!(Number.isInteger(sx) && Number.isInteger(sy) && sx >= 0 && sy >= 0 && sx < columns && sy < rows)) {
    throw new Error(`buildMap: start region (${sx}, ${sy}) is outside the ${columns}×${rows} grid`);
  }

  const crater = def.crater ?? null;
  if (crater !== null && !(Number.isInteger(crater.x) && Number.isInteger(crater.y) && crater.x >= 0 && crater.y >= 0 && crater.x < width && crater.y < height)) {
    throw new Error(`buildMap: crater (${crater.x}, ${crater.y}) is not a tile on the ${width}×${height} map`);
  }

  const lanes: MapLane[] = def.lanes.map(({ waypoints }) => ({ geometry: buildPath(waypoints) }));
  const laneTile = new Array<boolean>(width * height).fill(false);
  for (const { geometry } of lanes) {
    // A lane entering from the map's edge may start off the map; only its tiles on the map are lane tiles.
    for (const { x, y } of pathTiles(geometry.waypoints)) {
      if (x >= 0 && y >= 0 && x < width && y < height) laneTile[y * width + x] = true;
    }
  }

  return {
    width,
    height,
    terrain,
    regions,
    start: sy * columns + sx,
    lanes,
    laneTile,
    deposits,
    crater: crater === null ? null : { x: crater.x + 0.5, y: crater.y + 0.5 },
  };
}

function readTerrain(rows: readonly string[], name: string, set: (x: number, y: number, kind: number) => void): void {
  if (rows.length !== REGION_SIZE) throw new Error(`buildMap: ${name} has ${rows.length} rows, not ${REGION_SIZE}`);
  for (let y = 0; y < REGION_SIZE; y++) {
    const row = rows[y] ?? '';
    if (row.length !== REGION_SIZE) throw new Error(`buildMap: ${name} row ${y} has ${row.length} chars, not ${REGION_SIZE}`);
    for (let x = 0; x < REGION_SIZE; x++) {
      const char = row.charAt(x);
      const kind = terrainIndexOf(char);
      if (kind === undefined) throw new Error(`buildMap: ${name} has unknown terrain '${char}' at (${x}, ${y})`);
      set(x, y, kind);
    }
  }
}

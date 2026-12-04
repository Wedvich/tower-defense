import { CRATER_RING, CRATER_SIZE, REGION_CORE, REGION_SIZE, type Point } from '../config.ts';
import type { GameMapData, MapRegion } from './build.ts';
import { TERRAIN, TERRAIN_KINDS } from './terrain.ts';
import type { TerrainKind } from './types.ts';

type MapShape = Pick<GameMapData, 'width' | 'height'>;

/** Row-major index of integer `tile` in the map's per-tile arrays, or -1 off the map or for a non-integer tile. */
export function tileIndex(map: MapShape, { x, y }: Point): number {
  return tileIndexAt(map, x, y);
}

/** `tileIndex` taking numbers, for hot callers that shouldn't build a point. */
function tileIndexAt(map: MapShape, x: number, y: number): number {
  if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x >= map.width || y >= map.height) return -1;
  return y * map.width + x;
}

/** Terrain of integer `tile`, or undefined off the map. */
export function terrainAt(map: Pick<GameMapData, 'width' | 'height' | 'terrain'>, tile: Point): TerrainKind | undefined {
  const index = tileIndex(map, tile);
  return index === -1 ? undefined : TERRAIN_KINDS[map.terrain[index] ?? 0];
}

/** Whether integer `tile` is on the map and its terrain can be built on. */
export function isBuildable(map: Pick<GameMapData, 'width' | 'height' | 'terrain'>, tile: Point): boolean {
  const kind = terrainAt(map, tile);
  return kind !== undefined && TERRAIN[kind].buildable;
}

/** Index of the region integer `tile` is in, or undefined off the map. */
export function regionOf(map: MapShape, tile: Point): number | undefined {
  return regionAt(map, tile.x, tile.y);
}

/**
 * `regionOf` for integer tile `(x, y)`, taking numbers so a hot caller needn't build a point: `inFog` calls this per
 * enemy per tower per tick. Arithmetic, not a search: `buildMap` lays regions out row-major on a `REGION_SIZE` grid.
 */
export function regionAt(map: MapShape, x: number, y: number): number | undefined {
  if (tileIndexAt(map, x, y) === -1) return undefined;
  return Math.floor(y / REGION_SIZE) * (map.width / REGION_SIZE) + Math.floor(x / REGION_SIZE);
}

/** Whether any lane covers integer `tile`. */
export function isLaneTile(map: Pick<GameMapData, 'width' | 'height' | 'laneTile'>, tile: Point): boolean {
  const index = tileIndex(map, tile);
  return index !== -1 && map.laneTile[index] === true;
}

/** Tiles from the crater's centre tile to the edge of its ring, on either axis. */
const CRATER_REACH = (CRATER_SIZE - 1) / 2 + CRATER_RING;

/** Whether integer `tile` is on the crater's footprint or its ring. False on a map without a crater. */
export function isCraterTile(map: Pick<GameMapData, 'width' | 'height' | 'crater'>, tile: Point): boolean {
  if (map.crater === null || tileIndex(map, tile) === -1) return false;
  return Math.abs(tile.x - Math.floor(map.crater.x)) <= CRATER_REACH && Math.abs(tile.y - Math.floor(map.crater.y)) <= CRATER_REACH;
}

/** A region's lane core: `REGION_CORE` tiles square, centred in the region. `x, y` is its north-west tile. */
export function regionCore({ x, y, size }: MapRegion): MapRegion {
  const ring = (size - REGION_CORE) / 2;
  return { x: x + ring, y: y + ring, size: REGION_CORE };
}

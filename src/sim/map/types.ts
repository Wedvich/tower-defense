import type { Point, ResourceType } from '../config.ts';
import type { TERRAIN_KINDS } from './terrain.ts';

/** A kind of ground. Its rules are its row in `TERRAIN`; `GameMap.terrain` stores its index in `TERRAIN_KINDS`. */
export type TerrainKind = (typeof TERRAIN_KINDS)[number];

/**
 * A lane enemies walk, in world tiles and walking order: the first waypoint is the spawn, the last the exit. A lane
 * belongs to the map, not to a region: it may start in one region and end in another, or start off the map's edge.
 */
export type LaneDef = { readonly waypoints: readonly Point[] };

/** A deposit at the centre of integer `tile`, offset by its region's origin. */
export type DepositDef = { readonly resource: ResourceType; readonly tile: Point };

/**
 * One square region. `terrain` is `REGION_SIZE` rows of `REGION_SIZE` chars from `TERRAIN`, north row first. Lane tiles
 * aren't in it: they come from the map's lanes.
 */
export type RegionDef = {
  readonly terrain: readonly string[];
  readonly deposits: readonly DepositDef[];
};

/**
 * A whole map: `regions[ry][rx]`, every row the same length, the start region's region coordinates, the lanes and
 * the crater. Any size: a generator may emit one as well as a hand-written module.
 */
export type MapDef = {
  readonly regions: readonly (readonly RegionDef[])[];
  readonly start: Point;
  /** World tiles, in walking order (first is the spawn, last the exit). Listed in the order they open. */
  readonly lanes: readonly LaneDef[];
  /** The crater's centre tile, in world tiles. Optional, so test maps need none. */
  readonly crater?: Point;
};

import type { Point, ResourceType } from '../config.ts';
import type { TERRAIN_KINDS } from './terrain.ts';

/** A kind of ground. Its rules are its row in `TERRAIN`; `GameMap.terrain` stores its index in `TERRAIN_KINDS`. */
export type TerrainKind = (typeof TERRAIN_KINDS)[number];

/**
 * A lane enemies walk, in walking order: the first waypoint is the spawn, the last the exit. Waypoints are offset by
 * their region's origin and nothing more: one may lie outside the region, so a lane can enter from the map's edge.
 */
export type LaneDef = { readonly waypoints: readonly Point[] };

/** A deposit at the centre of integer `tile`, offset by its region's origin. */
export type DepositDef = { readonly resource: ResourceType; readonly tile: Point };

/**
 * One square region. `terrain` is `REGION_SIZE` rows of `REGION_SIZE` chars from `TERRAIN`, north row first. Lane tiles
 * aren't in it: they come from the lanes' waypoints.
 */
export type RegionDef = {
  readonly terrain: readonly string[];
  readonly lanes: readonly LaneDef[];
  readonly deposits: readonly DepositDef[];
};

/**
 * A whole map: `regions[ry][rx]`, every row the same length, and the start region's region coordinates. Any size: a
 * generator may emit one as well as a hand-written module.
 */
export type MapDef = {
  readonly regions: readonly (readonly RegionDef[])[];
  readonly start: Point;
};

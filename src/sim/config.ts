/**
 * Tunable numbers for the simulation, in one place.
 * Units: tiles for distance, ticks for time (see docs/ARCHITECTURE.md, "The tick").
 */

/** Simulation ticks per second. */
export const TICK_RATE = 60;
/** Seconds per tick. Systems use this, never real elapsed time. */
export const DT = 1 / TICK_RATE;

/** Game speeds the player can pick; `setSpeed` ignores anything else. */
export const GAME_SPEEDS = [1, 2, 4] as const;
export type GameSpeed = (typeof GAME_SPEEDS)[number];

/** Playing field size in tiles. Spans x in [0, MAP_WIDTH], y in [0, MAP_HEIGHT]. */
export const MAP_WIDTH = 16;
export const MAP_HEIGHT = 13;

/** A point on the ground, in tiles. */
export type Point = { readonly x: number; readonly y: number };

/**
 * Enemy path, in walking order: a U opening to the west. Enters at the west
 * edge, runs east, turns south, runs west and exits at the west edge.
 * Waypoints on tile centres (n + 0.5) keep the path on whole tiles.
 */
export const PATH_WAYPOINTS: readonly Point[] = [
  { x: 0, y: 2.5 },
  { x: 12.5, y: 2.5 },
  { x: 12.5, y: 10.5 },
  { x: 0, y: 10.5 },
];

/**
 * Radius of the arc enemies walk at each path corner, in tiles: larger turns more gently. Keep it
 * at most 0.5 so the curve stays inside the corner tile. Shrinks automatically where a segment is
 * too short to fit it. At 0.25 and ENEMY_SPEED a 90° corner takes about 16 ticks.
 */
export const PATH_CORNER_RADIUS = 0.25;

/** Ticks between enemy spawns (1.5 s). */
export const SPAWN_INTERVAL_TICKS = Math.round(1.5 * TICK_RATE);
/** Health a new enemy starts with. */
export const ENEMY_HEALTH = 10;
/** Enemy walking speed in tiles per second. */
export const ENEMY_SPEED = 1.5;

/** Lives at the start of a game. */
export const STARTING_LIVES = 20;
/** Lives lost when an enemy reaches the end of the path. */
export const LIVES_PER_LEAK = 1;

/** The tile the one pre-placed tower stands on (at its centre): inside the U, between its two long legs. */
export const TOWER_TILE: Point = { x: 6, y: 6 };
/**
 * Tower reach in tiles, centre to centre; an enemy exactly this far away is in range. Both long legs
 * are 4 tiles from the tower, so range must clear 4 by a margin: at 4.5 each leg's in-range chord is
 * ~4.1 tiles. Seed 1 over 10 minutes leaks 18.50%, first leak at tick 7973 (#65; before the 7-row U,
 * range 4 leaked 18.75%, first at tick 6493). Leaks plateau at 18–18.5% from 4.5 to 5, but climb
 * steeply below 4.25 (4.2 ~22%, 4.1 ~31%, 4 ~97%).
 */
export const TOWER_RANGE = 4.5;
/** Health one projectile takes off its target. */
export const TOWER_DAMAGE = 5;
/**
 * Ticks between shots. Balance hinges on this: two shots kill an enemy, so kill rate is roughly
 * fire rate / 2 against one spawn per 1.5 s. With seed 1 over 10 minutes, 48 ticks leaks ~8%, 51 ~19%,
 * 54 ~29%; at 45 or less nothing leaks.
 */
export const TOWER_FIRE_INTERVAL_TICKS = Math.round(0.85 * TICK_RATE);
/** Projectile speed in tiles per second; above ENEMY_SPEED, or a shot lands only once its target stops at the path end. */
export const PROJECTILE_SPEED = 8;
/**
 * How close to a shot's landing point its target must be for it to hit, in tiles. The lead is exact to the tick, but a
 * shot can land a tick early or late (ENEMY_SPEED / TICK_RATE = 0.025 tiles off), so this clears that with margin; an
 * enemy that changes speed in flight misses.
 */
export const PROJECTILE_HIT_RADIUS = 0.1;
/**
 * How fast a tower turns, in radians per second (720°/s: a half turn in 15 ticks). Towers fire only
 * once they face their target, so a retarget can delay a shot. The fire interval still dominates: with
 * seed 1 over 10 minutes, leaks stay ~19% and only the first leak comes earlier (#34).
 */
export const TOWER_TURN_RATE = (720 * Math.PI) / 180;
/** How far off its target's heading a tower may still fire, in radians (1°). */
export const TOWER_AIM_TOLERANCE = Math.PI / 180;

/** Towers the player may build on top of the starting one. */
export const EXTRA_TOWERS = 1;
/** Height in tiles a placed tower drops from; a pending tower hovers here. The drop's duration follows from it. */
export const TOWER_DROP_HEIGHT = 0.75;
/**
 * Acceleration of a dropping tower, in tiles/s². Kept from the original 1.5-tile, 0.35 s drop (#145), so any
 * height falls the same way instead of a fixed duration making low drops floaty.
 */
export const TOWER_DROP_GRAVITY = (2 * 1.5) / 0.35 ** 2;

/** Whole ticks a fall from rest takes to cover `height` tiles at `TOWER_DROP_GRAVITY`: √(2h/g). */
export function fallTicks(height: number): number {
  return Math.round(Math.sqrt((2 * height) / TOWER_DROP_GRAVITY) * TICK_RATE);
}

/** Gameplay ticks a placed tower takes to land (15, 0.25 s); it can't target or fire until then. */
export const TOWER_LANDING_TICKS = fallTicks(TOWER_DROP_HEIGHT);

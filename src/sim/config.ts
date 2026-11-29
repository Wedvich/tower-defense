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
export const MAP_HEIGHT = 12;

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
  { x: 12.5, y: 9.5 },
  { x: 0, y: 9.5 },
];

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

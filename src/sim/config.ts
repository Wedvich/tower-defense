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

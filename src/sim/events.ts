/**
 * Things that happened during a tick. Cleared at the start of the next tick, so
 * consumers must read them after every step. `tick` is the tick they happened in.
 */
export type GameEvent =
  | { type: 'pauseChanged'; paused: boolean; tick: number }
  | { type: 'speedChanged'; speed: number; tick: number };

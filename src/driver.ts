/**
 * The fixed-timestep driver (docs/ARCHITECTURE.md, "The tick"), kept out of
 * main.ts so it can be tested without a browser. Owner: gameplay dev.
 */
import { DT, selectClock, selectEvents, step, type GameEvent, type World } from './sim/index.ts';

/** Above this the game slows down instead of spiralling when frames are slow. */
export const MAX_STEPS_PER_FRAME = 5;

export interface FrameResult {
  /** How far real time is between the last two ticks, in [0, 1). */
  readonly alpha: number;
  /** Events from every step this frame, in order. */
  readonly events: readonly GameEvent[];
}

export interface FixedStepDriver {
  /** Advances the world by `realSeconds` of real time, scaled by game speed. */
  frame(realSeconds: number): FrameResult;
}

export function createFixedStepDriver(world: World): FixedStepDriver {
  let accumulator = 0;

  return {
    frame(realSeconds) {
      const events: GameEvent[] = [];
      const stepOnce = (): void => {
        step(world);
        events.push(...selectEvents(world));
      };

      if (selectClock(world).paused) {
        // One step applies pending commands (e.g. unpause). A paused step never advances the tick, so it
        // consumes no time and alpha holds where it was last drawn. On resume, carry on from there.
        stepOnce();
        if (selectClock(world).paused) return { alpha: accumulator / DT, events };
      }

      accumulator += Math.max(0, realSeconds) * selectClock(world).speed;
      let steps = 0;
      while (accumulator >= DT && steps < MAX_STEPS_PER_FRAME && !selectClock(world).paused) {
        stepOnce();
        accumulator -= DT;
        steps++;
      }
      // Drop the backlog we could not run; keeping it would make every later frame hit the cap too.
      if (accumulator >= DT) accumulator %= DT;
      return { alpha: accumulator / DT, events };
    },
  };
}

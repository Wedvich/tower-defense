/**
 * The current game: its world and the driver stepping it. Restart replaces both, since the sim has
 * no reset logic (docs/ARCHITECTURE.md, "The tick"). Kept out of main.ts so it can be tested
 * without a browser. Owner: gameplay dev.
 */
import { createFixedStepDriver, type FixedStepDriver, type FrameResult } from './driver.ts';
import { createWorld, setupGame, type World } from './sim/index.ts';

export interface GameSessionOptions {
  /** Called for the first game and on every restart. */
  readonly chooseSeed: () => number;
}

export interface GameSession {
  /** The current world. Read it again after `restart()`; never hold on to it. */
  readonly world: World;
  readonly seed: number;
  /** Drives the current world by `realSeconds` of real time. */
  frame(realSeconds: number): FrameResult;
  /** Runs one tick of the current world now; its events go out with the next `frame`'s. */
  step(): void;
  /** Starts a new game with a new world; the old world is never stepped again. */
  restart(): void;
}

export function createGameSession({ chooseSeed }: GameSessionOptions): GameSession {
  let game = startGame(chooseSeed());

  return {
    get world() {
      return game.world;
    },
    get seed() {
      return game.seed;
    },
    frame: (realSeconds) => game.driver.frame(realSeconds),
    step: () => game.driver.step(),
    restart() {
      game = startGame(chooseSeed());
    },
  };
}

interface Game {
  readonly world: World;
  readonly seed: number;
  readonly driver: FixedStepDriver;
}

function startGame(seed: number): Game {
  const world = createWorld({ seed });
  setupGame(world);
  return { world, seed, driver: createFixedStepDriver(world) };
}

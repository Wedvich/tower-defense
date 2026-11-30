/**
 * `?debug=1` hook for Playwright and humans (docs/ARCHITECTURE.md, "Testing and debugging").
 * Owner: gameplay dev.
 */
import type { ClientPoint } from './render/index.ts';
import type { GameSession } from './session.ts';
import {
  enqueueCommand,
  selectBuild,
  selectHud,
  selectSelection,
  step,
  type BuildView,
  type Hud,
  type SelectionView,
  type World,
} from './sim/index.ts';

export interface DebugApi {
  /** The current world; a new one after `restart()`. */
  readonly world: World;
  /** Starts a new game, like the Restart button. */
  restart(): void;
  /** Advances exactly `n` ticks right now, whether or not the game is paused; stays paused if it was. */
  step(n?: number): void;
  /** Pauses now (no-op if already paused). Like the Pause button, the pausing step still runs one tick. */
  pause(): void;
  /**
   * Resumes now without running a tick (no-op if not paused); ticks carry on from the next frame.
   * Events from steps run by this hook never reach the driver's FrameResult.
   */
  resume(): void;
  /** Queues a speed change; applied on the next step. */
  setSpeed(speed: number): void;
  hud(): Hud;
  /** Client pixels of sim ground point (x, y), as drawn last frame: where to click a tile or tower. */
  screenOf(x: number, y: number): ClientPoint;
  selection(): SelectionView | null;
  /** Towers left to build, what building makes, and the pending tower, if any. */
  build(): BuildView;
}

export interface DebugOptions {
  /** Sim ground point to client pixels; `Renderer.project` in the game. */
  readonly project: (x: number, y: number) => ClientPoint;
}

declare global {
  interface Window {
    __game?: DebugApi;
  }
}

/** Every call reads `session.world` afresh, so the hook follows restarts. */
export function installDebugApi(session: Pick<GameSession, 'world' | 'restart'>, options: DebugOptions): DebugApi {
  // Pausing and resuming go through commands like the UI, so the world stays replayable.
  const setPaused = (paused: boolean): void => {
    const { world } = session;
    if (selectHud(world).paused === paused) return;
    enqueueCommand(world, { type: 'togglePause' });
    // Applies the command. Pause and resume take effect from the next step, so pausing runs one
    // more tick and resuming runs none. `step` relies on the two adding up to exactly one tick.
    step(world);
  };

  const api: DebugApi = {
    get world() {
      return session.world;
    },
    restart: () => session.restart(),
    step(n = 1) {
      if (n < 1) return;
      const { world } = session;
      const wasPaused = selectHud(world).paused;
      if (wasPaused) enqueueCommand(world, { type: 'togglePause' });
      for (let i = 0; i < n; i++) step(world);
      if (wasPaused) setPaused(true);
    },
    pause: () => setPaused(true),
    resume: () => setPaused(false),
    setSpeed: (speed) => enqueueCommand(session.world, { type: 'setSpeed', speed }),
    hud: () => selectHud(session.world),
    screenOf: (x, y) => options.project(x, y),
    selection: () => selectSelection(session.world),
    build: () => selectBuild(session.world),
  };
  window.__game = api;
  return api;
}

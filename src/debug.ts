/**
 * `?debug=1` hook for Playwright and humans (docs/ARCHITECTURE.md, "Testing and debugging").
 * Owner: gameplay dev.
 */
import { enqueueCommand, selectHud, step, type Hud, type World } from './sim/index.ts';

export interface DebugApi {
  readonly world: World;
  /** Advances exactly `n` ticks right now, whether or not the game is paused; stays paused if it was. */
  step(n?: number): void;
  /** Pauses immediately (no-op if already paused). */
  pause(): void;
  /**
   * Resumes now and runs one tick (no-op if not paused). Events from ticks run by this hook
   * (here, `step` and `pause`) never reach the driver's FrameResult.
   */
  resume(): void;
  /** Queues a speed change; applied on the next tick. */
  setSpeed(speed: number): void;
  hud(): Hud;
}

declare global {
  interface Window {
    __game?: DebugApi;
  }
}

export function installDebugApi(world: World): DebugApi {
  // Pausing and resuming go through commands like the UI, so the world stays replayable.
  const setPaused = (paused: boolean): void => {
    if (selectHud(world).paused === paused) return;
    enqueueCommand(world, { type: 'togglePause' });
    // Applies the command. Pausing: gameplay is skipped. Resuming: runs one tick.
    step(world);
  };

  const api: DebugApi = {
    world,
    step(n = 1) {
      if (n < 1) return;
      const wasPaused = selectHud(world).paused;
      if (wasPaused) enqueueCommand(world, { type: 'togglePause' });
      for (let i = 0; i < n; i++) step(world);
      if (wasPaused) setPaused(true);
    },
    pause: () => setPaused(true),
    resume: () => setPaused(false),
    setSpeed: (speed) => enqueueCommand(world, { type: 'setSpeed', speed }),
    hud: () => selectHud(world),
  };
  window.__game = api;
  return api;
}

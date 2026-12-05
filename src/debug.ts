/**
 * `?debug=1` hook for Playwright and humans (docs/ARCHITECTURE.md, "Testing and debugging").
 * Owner: gameplay dev.
 */
import type { CameraHolder, CameraView } from './cameraHolder.ts';
import type { ClientPoint } from './render/index.ts';
import type { GameSession } from './session.ts';
import {
  enqueueCommand,
  selectBuild,
  selectHud,
  selectSelection,
  type BuildView,
  type Hud,
  type Point,
  type SelectionView,
  type World,
} from './sim/index.ts';

export interface DebugApi {
  /** The current world; a new one after `restart()`. */
  readonly world: World;
  /** Starts a new game, like the Restart button. */
  restart(): void;
  /**
   * Advances exactly `n` ticks right now, whether or not the game is paused; stays paused if it was. Their events reach
   * render with the next frame's, like the driver's own steps'.
   */
  step(n?: number): void;
  /** Pauses now (no-op if already paused). Like the Pause button, the pausing step still runs one tick. */
  pause(): void;
  /** Resumes now without running a tick (no-op if not paused); ticks carry on from the next frame. */
  resume(): void;
  /** Queues a speed change; applied on the next step. */
  setSpeed(speed: number): void;
  hud(): Hud;
  /**
   * Client pixels of sim ground point (x, y), as drawn last frame: where to click a tile or tower. Only meaningful for
   * a point on screen, so `await lookAt` it first.
   */
  screenOf(x: number, y: number): ClientPoint;
  /** Centres the camera on (x, y), at `zoom` if given. Resolves once a frame has been drawn with that view. */
  lookAt(x: number, y: number, zoom?: number): Promise<void>;
  /** The current camera view. */
  camera(): CameraView;
  selection(): SelectionView | null;
  /** Towers left to build, what building makes, and the pending tower, if any. */
  build(): BuildView;
  /** The integer tiles build-site markers were drawn at last frame: the free deposits while placing a mine. */
  siteMarkers(): Point[];
}

export interface DebugOptions {
  /** Sim ground point to client pixels; `Renderer.project` in the game. */
  readonly project: (x: number, y: number) => ClientPoint;
  /** `Renderer.siteMarkers` in the game. */
  readonly siteMarkers: () => readonly Point[];
  /** The camera `main.ts` draws from. */
  readonly camera: Pick<CameraHolder, 'view' | 'lookAt'>;
  /** Resolves after the next frame is drawn. */
  readonly nextFrame: () => Promise<void>;
}

declare global {
  interface Window {
    __game?: DebugApi;
  }
}

/** Every call reads `session.world` afresh, so the hook follows restarts. */
export function installDebugApi(session: Pick<GameSession, 'world' | 'restart' | 'step'>, options: DebugOptions): DebugApi {
  // Pausing and resuming go through commands like the UI, so the world stays replayable.
  const setPaused = (paused: boolean): void => {
    const { world } = session;
    if (selectHud(world).paused === paused) return;
    enqueueCommand(world, { type: 'togglePause' });
    // Applies the command. Pause and resume take effect from the next step, so pausing runs one
    // more tick and resuming runs none. `step` relies on the two adding up to exactly one tick.
    session.step();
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
      for (let i = 0; i < n; i++) session.step();
      if (wasPaused) setPaused(true);
    },
    pause: () => setPaused(true),
    resume: () => setPaused(false),
    setSpeed: (speed) => enqueueCommand(session.world, { type: 'setSpeed', speed }),
    hud: () => selectHud(session.world),
    screenOf: (x, y) => options.project(x, y),
    lookAt(x, y, zoom) {
      options.camera.lookAt({ x, y }, zoom);
      return options.nextFrame();
    },
    camera: () => options.camera.view(),
    selection: () => selectSelection(session.world),
    build: () => selectBuild(session.world),
    siteMarkers: () => options.siteMarkers().map(({ x, y }) => ({ x, y })),
  };
  window.__game = api;
  return api;
}

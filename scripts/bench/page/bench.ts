/**
 * The bench page. `run.mjs` builds it with Vite and drives `window.__bench` from Playwright.
 *
 * Every measurement is two calls: `prepare()` builds a fresh world of the chosen scenario (`stress.ts`, `bigmap.ts`) and
 * primes it, then a timed call runs on it. Profilers wrap only the timed call. Each run gets the same world, so runs are
 * identical; the JIT stays warm.
 */
import '../../../src/ui/styles.css';
import { Material, Object3D, Scene } from 'three';
import { defaultView } from '../../../src/cameraHolder.ts';
import { createFixedStepDriver, type FixedStepDriver } from '../../../src/driver.ts';
import { createRenderer, type Renderer } from '../../../src/render/index.ts';
import { WorldView } from '../../../src/render/worldView.ts';
import { Enemy, Projectile } from '../../../src/sim/components.ts';
import type { ComponentDef, JsonObject } from '../../../src/sim/ecs/world.ts';
import type { Command, Point, World, WorldReader } from '../../../src/sim/index.ts';
import {
  DT,
  enqueueCommand,
  selectBuild,
  selectEvents,
  selectHud,
  selectMap,
  selectPlacement,
  selectSelection,
  serialize,
} from '../../../src/sim/index.ts';
import { ALWAYS_SYSTEMS, GAMEPLAY_SYSTEMS } from '../../../src/sim/systems/order.ts';
import { ZOOM_MIN } from '../../../src/ui/camera.ts';
import {
  createCameraController,
  createHud,
  createInput,
  createSelectionPanel,
  type CameraController,
  type HudView,
  type InputController,
  type SelectionPanelView,
} from '../../../src/ui/index.ts';
import { bigmap } from './bigmap.ts';
import { DRAWS, GL_CALLS, ownerOf, trianglesOf } from './draws.ts';
import { HAS_FOG, startFogTimer } from './fog.ts';
import { HAS_MINIMAP, mountMinimap } from './minimap.ts';
import type { BenchMinimap } from './no-minimap.ts';
import type { Scenario } from './scene.ts';
import { stress } from './stress.ts';

/** Every scenario `prepare` can build, by name (`run.mjs --scenarios`). */
const SCENARIOS: Readonly<Record<string, Scenario>> = { stress, bigmap };

/** `SCENARIOS[name]`, or throws: `name` comes from `run.mjs`, unchecked. */
function scenarioNamed(name: string): Scenario {
  const scenario = SCENARIOS[name];
  if (scenario === undefined) throw new Error(`unknown scenario '${name}'`);
  return scenario;
}

const now = (): number => performance.now();

/** Ticks run before timing, so the field fills with projectiles and effects and leaves its evenly spread start. */
const PRIME_TICKS = 600;

interface PrepareOptions {
  readonly scenario?: string;
  readonly seed?: number;
  readonly speed?: number;
}

interface FramesOptions {
  readonly frames: number;
  readonly warmup?: number;
  /** A camera pass from VIEWS. */
  readonly view?: string;
}

interface Prepared {
  readonly world: World;
  readonly scenario: Scenario;
}

/** The world `prepare` built and its scenario, for the next timed call. */
let prepared: Prepared | undefined;

function take(): Prepared {
  if (prepared === undefined) throw new Error('call __bench.prepare() first');
  const taken = prepared;
  prepared = undefined;
  return taken;
}

function count<T extends JsonObject>(world: WorldReader, def: ComponentDef<T>): number {
  let n = 0;
  for (const _row of world.query(def)) n++;
  return n;
}

/** FNV-1a over the serialized world: equal hashes mean the run was deterministic. */
function hash(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(16).padStart(8, '0');
}

/** Smallest non-zero step of `performance.now()`, in ms: the timer resolution this page gets. */
function timerResolution(): number {
  let best = Infinity;
  for (let i = 0; i < 200; i++) {
    const a = now();
    let b = now();
    while (b === a) b = now();
    best = Math.min(best, b - a);
  }
  return best;
}

function webglRenderer(): string {
  const gl = document.createElement('canvas').getContext('webgl2');
  if (!gl) return 'none';
  const ext = gl.getExtension('WEBGL_debug_renderer_info');
  return String(ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
}

/** Renderer, camera, input, HUD, selection panel and minimap, as `src/main.ts` wires them. */
interface Game {
  /** The world the camera and `send` act on. */
  readonly holder: { world: World };
  readonly renderer: Renderer;
  readonly camera: CameraController;
  readonly input: InputController;
  readonly hud: HudView;
  readonly selectionPanel: SelectionPanelView;
  readonly minimap: BenchMinimap;
  /** For the selection panel's mine build, as `src/main.ts`'s `canPlaceMine`. */
  readonly canPlaceMine: (tile: Point) => boolean;
}

/** The page's mount point `selector`, or throws: `index.html` has the game's. */
function mountPoint(selector: string): HTMLElement {
  const element = document.querySelector<HTMLElement>(selector);
  if (element === null) throw new Error(`no ${selector} in the bench page`);
  return element;
}

/**
 * The `Game`, created once per page by `mount`. `holder.world` starts as an unprimed `scenario` world, for the
 * camera's home view, and each timed call swaps in its own.
 */
let game: Game | undefined;
function mountGame(scenario: Scenario): Game {
  if (game !== undefined) return game;
  const world = scenario.create(scenario.params.seed);
  const holder = { world };
  const send = (command: Command): void => enqueueCommand(holder.world, command);
  const renderer = createRenderer(mountPoint('#game'));
  const groundAt = (x: number, y: number): Point | null => renderer.groundAt(x, y);
  const viewport = (): DOMRect => renderer.canvas.getBoundingClientRect();
  const camera = createCameraController({ world: () => holder.world, groundAt, viewport, home: defaultView(world) });
  const input = createInput(renderer.canvas, { send, pick: (x, y) => renderer.pick(x, y), camera });
  const uiRoot = mountPoint('#ui');
  const hud = createHud(uiRoot, { send, restart: () => {}, build: (kind, tower) => input.startPlacement(kind, tower) });
  const selectionPanel = createSelectionPanel(uiRoot, send);
  const minimap = mountMinimap(uiRoot, { groundAt, viewport, lookAt: (point) => camera.lookAt(point) });
  const canPlaceMine = (tile: Point): boolean => selectPlacement(holder.world, tile, 'mine').ok;
  game = { holder, renderer, camera, input, hud, selectionPanel, minimap, canPlaceMine };
  return game;
}

function mounted(): Game {
  if (game === undefined) throw new Error('call __bench.mount() first');
  return game;
}

const nextFrame = (): Promise<number> => new Promise((resolve) => requestAnimationFrame(resolve));

/** A frame's phases, in the order `runFrame` runs them. */
const PHASES = ['sim', 'input', 'camera', 'render', 'minimap', 'hud'] as const;

/**
 * Each timed frame busy-waits, untimed, until this long after it started (#198). With lighter frames the main thread
 * idles more of each 16.7 ms rAF interval, and macOS lowers its clock or moves it to an efficiency core: PR #199's
 * lighter ×1 frames read Chromium ×1 p99 +44%, with its unchanged sim phase ~20% slower. Padding keeps the duty cycle
 * the same on both sides, whatever the code costs. Above every engine's padded p99 frame (≤ ~5 ms) and well under the
 * frame budget. Recorded in `info()`, so a result file says whether its frames were padded.
 */
const FRAME_PAD_MS = 10;

function padFrame(t0: number): void {
  const until = t0 + FRAME_PAD_MS;
  while (now() < until);
}

/**
 * Camera passes (#262 §9), by name: each sets the view through the camera controller before a pass's frames and may
 * return a function to run before each frame. `run.mjs` runs `frames` and `drawStats` once per view.
 * - `default`: the view a new game starts at (the camera's home).
 * - `zoomedOut`: `ZOOM_MIN`, centred on the map: the most the camera shows, for §9's zoomed-out rows.
 * - `panning`: default zoom from the map's centre, with the right arrow key held, so the controller's `update` pans
 *   every frame, as a player's key pan does. The camera's 45° yaw makes that a diagonal on the ground (+x, −y) toward
 *   the `(width, 0)` corner, sliding along an edge once one axis is clamped. When x reaches the map's edge it holds left
 *   instead, back across to `(0, height)`, and so on. Part of the pass is near the corners, with less map in view, so
 *   its draw counts aren't one fixed scene.
 */
const VIEWS: Readonly<Record<string, (camera: CameraController, world: World) => (() => void) | undefined>> = {
  default(camera) {
    camera.home();
    return undefined;
  },
  zoomedOut(camera, world) {
    const { width, height } = selectMap(world);
    camera.lookAt({ x: width / 2, y: height / 2 }, ZOOM_MIN);
    return undefined;
  },
  panning(camera, world) {
    const { width, height } = selectMap(world);
    camera.lookAt({ x: width / 2, y: height / 2 }, 1);
    let key: 'left' | 'right' = 'right';
    camera.key(key, true);
    return () => {
      // The controller clamps the centre to the map, so it comes to rest on the edge.
      const { x } = camera.view().center;
      if (key === 'right' ? x < width : x > 0) return;
      camera.key(key, false);
      key = key === 'right' ? 'left' : 'right';
      camera.key(key, true);
    };
  },
};

/** Puts the camera in `view` for a pass, with no key held from an earlier pass; returns the per-frame step. */
function enterView(camera: CameraController, world: World, view: string): () => void {
  const setView = VIEWS[view];
  if (setView === undefined) throw new Error(`unknown view '${view}'`);
  camera.releaseKeys();
  return setView(camera, world) ?? (() => {});
}

/** `performance.now()` before each of PHASES and after the last: one more than PHASES. */
type Stamps = readonly [number, number, number, number, number, number, number];

/** Phase `p`'s time in `stamps`. */
function phaseMs(stamps: Stamps, p: number): number {
  const start = stamps[p];
  const end = stamps[p + 1];
  if (start === undefined || end === undefined) throw new Error(`no stamps for phase ${p}`);
  return end - start;
}

/**
 * One frame as `src/main.ts` runs it, fed exactly 1/60 s, plus the bench's top-up (untimed). Returns PHASES' stamps.
 * The HUD phase includes the selection panel. The minimap runs after render, as in `src/main.ts`, so its view outline
 * sees this frame's camera; the judged tail (`nonRender` in `stats.mjs`) takes it in. `frames` times the fog pass inside
 * render (`fog.ts`).
 */
function runFrame(
  world: World,
  scenario: Scenario,
  driver: FixedStepDriver,
  { renderer, camera, input, hud, selectionPanel, minimap, canPlaceMine }: Game,
): Stamps {
  const t0 = now();
  const { alpha, events } = driver.frame(DT);
  const t1 = now();
  const overlay = { ...input.update(world), placing: input.placing };
  const t2 = now();
  camera.update(DT);
  const t3 = now();
  const realTime = t0 / 1000;
  renderer.render(world, { alpha, events, overlay, view: camera.view(), realTime });
  const t4 = now();
  minimap.update(world, { events, realTime });
  const t5 = now();
  const hudView = selectHud(world);
  const mineCost = selectBuild(world, 'mine').cost;
  hud.update(hudView, {
    placing: input.placing,
    costs: { tower: selectBuild(world, 'tower').cost, mine: mineCost },
    towers: { basic: selectBuild(world, 'tower', 'basic'), acid: selectBuild(world, 'tower', 'acid') },
  });
  selectionPanel.update(selectSelection(world), { gold: hudView.gold, cost: mineCost, canPlace: canPlaceMine });
  const t6 = now();
  scenario.topUp(world, events);
  return [t0, t1, t2, t3, t4, t5, t6];
}

/**
 * Counts draws per owner (`ownerOf`) into `owners` until the returned function is called: the main pass through
 * `Material.onBeforeRender`, which Three.js calls for every object it draws, and the shadow pass through
 * `Object3D.onBeforeShadow`. Hooked on the prototypes; nothing in `src/` overrides either of these two.
 */
function countOwners(owners: Record<string, number>): () => void {
  const material = Object.getOwnPropertyDescriptor(Material.prototype, 'onBeforeRender');
  const shadow = Object.getOwnPropertyDescriptor(Object3D.prototype, 'onBeforeShadow');
  if (material === undefined || shadow === undefined) throw new Error('Three.js moved onBeforeRender or onBeforeShadow');
  const add = (object: Object3D): void => {
    const owner = ownerOf(object);
    owners[owner] = (owners[owner] ?? 0) + 1;
  };
  Material.prototype.onBeforeRender = function counted(_renderer, _scene, _camera, _geometry, object) {
    add(object);
  };
  Object3D.prototype.onBeforeShadow = function counted(this: Object3D) {
    add(this);
  };
  return () => {
    Object.defineProperty(Material.prototype, 'onBeforeRender', material);
    Object.defineProperty(Object3D.prototype, 'onBeforeShadow', shadow);
  };
}

/**
 * Wraps each of GL_CALLS on `WebGL2RenderingContext.prototype` to count it into `counts`, and each draw's triangles
 * into `triangles.n`, until the returned function is called.
 */
function countGlCalls(counts: Record<string, number>, triangles: { n: number }): () => void {
  const proto = WebGL2RenderingContext.prototype;
  const originals = GL_CALLS.map((name) => {
    const descriptor = Object.getOwnPropertyDescriptor(proto, name);
    if (descriptor === undefined) throw new Error(`WebGL2RenderingContext has no ${name}`);
    return { name, descriptor };
  });
  for (const { name, descriptor } of originals) {
    const original: unknown = descriptor.value;
    if (typeof original !== 'function') throw new Error(`WebGL2RenderingContext.${name} is not a method`);
    const draw = DRAWS[name];
    Object.defineProperty(proto, name, {
      ...descriptor,
      value: function counted(this: WebGL2RenderingContext, ...args: unknown[]): unknown {
        counts[name] = (counts[name] ?? 0) + 1;
        if (draw !== undefined) triangles.n += trianglesOf(this, ...draw(args));
        return Reflect.apply(original, this, args);
      },
    });
  }
  return () => {
    for (const { name, descriptor } of originals) Object.defineProperty(proto, name, descriptor);
  };
}

const bench = {
  scenarios: Object.keys(SCENARIOS),

  info() {
    return {
      userAgent: navigator.userAgent,
      crossOriginIsolated: window.crossOriginIsolated,
      timerResolutionMs: timerResolution(),
      framePadMs: FRAME_PAD_MS,
      minimap: HAS_MINIMAP,
      fog: HAS_FOG,
      webgl: webglRenderer(),
      devicePixelRatio: window.devicePixelRatio,
      viewport: { width: window.innerWidth, height: window.innerHeight },
    };
  },

  views: Object.keys(VIEWS),

  /**
   * Mounts the canvas, camera, HUD and input listeners, so the pointer can be put over the canvas before frames run.
   * `scenario` gives the camera a world until the first timed call.
   */
  mount({ scenario = 'stress' }: { readonly scenario?: string } = {}): void {
    mountGame(scenarioNamed(scenario));
  },

  /** Builds and primes a `scenario` world for the next timed call; `speed` is queued for frame runs. */
  prepare({ scenario: name = 'stress', seed, speed = 1 }: PrepareOptions = {}): void {
    const scenario = scenarioNamed(name);
    const world = scenario.create(seed ?? scenario.params.seed);
    for (let i = 0; i < PRIME_TICKS; i++) scenario.step(world);
    if (speed !== 1) enqueueCommand(world, { type: 'setSpeed', speed });
    prepared = { world, scenario };
  },

  /** Times `ticks` scenario steps (step + top-up). */
  sim({ ticks }: { readonly ticks: number }) {
    const { world, scenario } = take();
    const before = selectHud(world);
    const t0 = now();
    for (let i = 0; i < ticks; i++) scenario.step(world);
    const ms = now() - t0;
    const hud = selectHud(world);
    const timed = { kills: hud.kills - before.kills, leaks: hud.leaks - before.leaks };
    scenario.assertFlow(timed);
    return {
      ms,
      enemies: count(world, Enemy),
      projectiles: count(world, Projectile),
      ...timed,
      hash: hash(serialize(world)),
    };
  },

  /**
   * Like `sim`, but times each system on its own (the same work `step` does, split up). Mirrors `step` in
   * `src/sim/world.ts` minus its `paused` check (a scenario world never pauses): change both together. Timer overhead
   * makes the total a little higher than `sim`; use it for shares, not for the headline number.
   */
  simBreakdown({ ticks }: { readonly ticks: number }): Record<string, number> {
    const { world, scenario } = take();
    const totals: Record<string, number> = { ALWAYS_SYSTEMS: 0 };
    for (const system of GAMEPLAY_SYSTEMS) totals[system.name] = 0;
    totals.applyDeferred = 0;
    totals.topUp = 0;
    const add = (name: string, ms: number): void => {
      totals[name] = (totals[name] ?? 0) + ms;
    };
    for (let i = 0; i < ticks; i++) {
      let t = now();
      world.runSystems(ALWAYS_SYSTEMS);
      let t2 = now();
      add('ALWAYS_SYSTEMS', t2 - t);
      for (const system of GAMEPLAY_SYSTEMS) {
        t = t2;
        world.runSystems([system]);
        t2 = now();
        add(system.name, t2 - t);
      }
      world.applyDeferred();
      t = now();
      add('applyDeferred', t - t2);
      scenario.topUp(world, selectEvents(world));
      add('topUp', now() - t);
    }
    return totals;
  },

  /**
   * Full frames (sim, render, UI) as `src/main.ts` runs them, one per animation frame, each fed exactly 1/60 s of real
   * time so the number of steps per frame is deterministic (1 at ×1, 4 at ×4). Times the CPU side of each frame; the
   * GPU shows up only when it makes WebGL calls block. The pointer sits over the field, so input picks every frame.
   * `view` is a camera pass from VIEWS; the camera controller's `update` gets the same 1/60 s. `phases` holds each
   * frame's time per phase (PHASES), so tails can be judged without render, and every frame is padded to FRAME_PAD_MS
   * so the CPU's duty cycle doesn't depend on the code (#198). `fog` holds each frame's fog pass, timed inside render
   * (`fog.ts`), timer included, and the timer's calibrated cost per call; it is undefined on a base without fog.
   */
  async frames({ frames, warmup = 30, view = 'default' }: FramesOptions) {
    const parts = mounted();
    const { world, scenario } = take();
    parts.holder.world = world;
    const moveView = enterView(parts.camera, world, view);
    const driver = createFixedStepDriver(world);
    const times = new Float64Array(frames);
    const intervals = new Float64Array(frames);
    const phases = PHASES.map((phase) => ({ phase, ms: new Float64Array(frames) }));
    const fogTimer = startFogTimer();
    const fog = { ms: new Float64Array(frames), calls: new Float64Array(frames) };
    try {
      let last = await nextFrame();
      for (let i = -warmup; i < frames; i++) {
        const stamp = await nextFrame();
        moveView();
        const stamps = runFrame(world, scenario, driver, parts);
        const fogSpent = fogTimer?.take();
        padFrame(stamps[0]);
        if (i >= 0) {
          times[i] = stamps[PHASES.length] - stamps[0];
          intervals[i] = stamp - last;
          for (const [p, { ms }] of phases.entries()) ms[i] = phaseMs(stamps, p);
          fog.ms[i] = fogSpent?.ms ?? 0;
          fog.calls[i] = fogSpent?.calls ?? 0;
        }
        last = stamp;
      }
    } finally {
      fogTimer?.stop();
      parts.camera.releaseKeys();
    }
    return {
      times: Array.from(times),
      intervals: Array.from(intervals),
      phases: Object.fromEntries(phases.map(({ phase, ms }) => [phase, Array.from(ms)])),
      // Inside render, so not a phase of its own: `nonRender` in `stats.mjs` adds up every phase but render.
      fog: fogTimer === undefined ? undefined : { ms: Array.from(fog.ms), calls: Array.from(fog.calls), overheadMs: fogTimer.overheadMs },
      enemies: count(world, Enemy),
    };
  },

  /**
   * Render-side entity sync alone (`WorldView.update` into a detached scene, no WebGL), over `frames` frames at ×1.
   * Splits the frame's render phase into our scene-graph upkeep and Three.js/WebGL submission.
   */
  sceneSync({ frames }: { readonly frames: number }): { ms: number } {
    const { world, scenario } = take();
    const driver = createFixedStepDriver(world);
    const view = new WorldView(new Scene());
    const overlay = { hovered: null, ghost: null, placing: null };
    // Render reads the camera view; `WorldView` doesn't. Real time only moves placement aids, and nothing is placed.
    const camera = defaultView(world);
    let total = 0;
    for (let i = 0; i < frames; i++) {
      const { alpha, events } = driver.frame(DT);
      const t = now();
      view.update(world, { alpha, events, overlay, view: camera, realTime: 0 });
      total += now() - t;
      scenario.topUp(world, events);
    }
    return { ms: total };
  },

  /**
   * WebGL calls, triangles and draws per owner (`ownerOf` in `draws.ts`) per frame over `frames` frames in `view`,
   * shadow pass included. Not timed.
   */
  async drawStats({ frames = 30, view = 'default' }: Partial<FramesOptions>) {
    const parts = mounted();
    const { world, scenario } = take();
    parts.holder.world = world;
    const moveView = enterView(parts.camera, world, view);
    const driver = createFixedStepDriver(world);
    const counts: Record<string, number> = Object.fromEntries(GL_CALLS.map((name) => [name, 0]));
    const owners: Record<string, number> = {};
    const triangles = { n: 0 };
    const stopGl = countGlCalls(counts, triangles);
    const stopOwners = countOwners(owners);
    try {
      for (let i = 0; i < frames; i++) {
        await nextFrame();
        moveView();
        runFrame(world, scenario, driver, parts);
      }
    } finally {
      stopGl();
      stopOwners();
      parts.camera.releaseKeys();
    }
    const perFrame = (record: Readonly<Record<string, number>>): Record<string, number> =>
      Object.fromEntries(Object.entries(record).map(([name, n]) => [name, n / frames]));
    return {
      perFrame: perFrame(counts),
      ownersPerFrame: perFrame(owners),
      trianglesPerFrame: triangles.n / frames,
      enemies: count(world, Enemy),
      projectiles: count(world, Projectile),
    };
  },
};

// `run.mjs` drives it from Playwright. Assigned rather than declared on `Window`, which would add it to `src/`'s types.
Object.assign(window, { __bench: bench });

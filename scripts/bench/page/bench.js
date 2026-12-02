/**
 * The bench page. `run.mjs` builds it with Vite and drives `window.__bench` from Playwright.
 *
 * Every measurement is two calls: `prepare()` builds a fresh world of the chosen scenario (`stress.js`, `bigmap.js`) and
 * primes it, then a timed call runs on it. Profilers wrap only the timed call. Each run gets the same world, so runs are
 * identical; the JIT stays warm.
 */
import '../../../src/ui/styles.css';
import { Material, Object3D, Scene } from 'three';
import { defaultView } from '../../../src/cameraHolder.ts';
import { createFixedStepDriver } from '../../../src/driver.ts';
import { createRenderer } from '../../../src/render/index.ts';
import { WorldView } from '../../../src/render/worldView.ts';
import { Enemy, Projectile } from '../../../src/sim/components.ts';
import { DT, enqueueCommand, selectBuild, selectEvents, selectHud, selectMap, selectSelection, serialize } from '../../../src/sim/index.ts';
import { ALWAYS_SYSTEMS, GAMEPLAY_SYSTEMS } from '../../../src/sim/systems/order.ts';
import { ZOOM_MIN } from '../../../src/ui/camera.ts';
import { createCameraController, createHud, createInput, createSelectionPanel } from '../../../src/ui/index.ts';
import { bigmap } from './bigmap.js';
import { DRAWS, GL_CALLS, ownerOf, trianglesOf } from './draws.js';
import { stress } from './stress.js';

/** Every scenario `prepare` can build, by name (`run.mjs --scenarios`). */
const SCENARIOS = { stress, bigmap };

const now = () => performance.now();

/** Ticks run before timing, so the field fills with projectiles and effects and leaves its evenly spread start. */
const PRIME_TICKS = 600;

/** The world `prepare` built and its scenario, for the next timed call. */
let prepared;

function take() {
  if (prepared === undefined) throw new Error('call __bench.prepare() first');
  const taken = prepared;
  prepared = undefined;
  return taken;
}

function count(world, def) {
  let n = 0;
  for (const _row of world.query(def)) n++;
  return n;
}

/** FNV-1a over the serialized world: equal hashes mean the run was deterministic. */
function hash(text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(16).padStart(8, '0');
}

/** Smallest non-zero step of `performance.now()`, in ms: the timer resolution this page gets. */
function timerResolution() {
  let best = Infinity;
  for (let i = 0; i < 200; i++) {
    const a = now();
    let b = now();
    while (b === a) b = now();
    best = Math.min(best, b - a);
  }
  return best;
}

function webglRenderer() {
  const gl = document.createElement('canvas').getContext('webgl2');
  if (!gl) return 'none';
  const ext = gl.getExtension('WEBGL_debug_renderer_info');
  return String(ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
}

/**
 * Renderer, camera, input and HUD, wired as in `src/main.ts`, created once per page by `mount`. `holder.world` starts
 * as an unprimed `scenario` world, for the camera's home view, and each timed call swaps in its own.
 */
let game;
function mountGame(scenario) {
  if (game !== undefined) return game;
  const world = scenario.create(scenario.params.seed);
  const holder = { world };
  const send = (command) => enqueueCommand(holder.world, command);
  const renderer = createRenderer(document.querySelector('#game'));
  const camera = createCameraController({
    world: () => holder.world,
    groundAt: (x, y) => renderer.groundAt(x, y),
    viewport: () => renderer.canvas.getBoundingClientRect(),
    home: defaultView(world),
  });
  const input = createInput(renderer.canvas, { send, pick: (x, y) => renderer.pick(x, y), camera });
  const uiRoot = document.querySelector('#ui');
  const hud = createHud(uiRoot, { send, restart: () => {}, build: (kind) => input.startPlacement(kind) });
  const selectionPanel = createSelectionPanel(uiRoot);
  game = { holder, renderer, camera, input, hud, selectionPanel };
  return game;
}

function mounted() {
  if (game === undefined) throw new Error('call __bench.mount() first');
  return game;
}

const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve));

/** A frame's phases, in the order `runFrame` runs them. */
const PHASES = ['sim', 'input', 'camera', 'render', 'hud'];

/**
 * Each timed frame busy-waits, untimed, until this long after it started (#198). With lighter frames the main thread
 * idles more of each 16.7 ms rAF interval, and macOS lowers its clock or moves it to an efficiency core: PR #199's
 * lighter ×1 frames read Chromium ×1 p99 +44%, with its unchanged sim phase ~20% slower. Padding keeps the duty cycle
 * the same on both sides, whatever the code costs. Above every engine's padded p99 frame (≤ ~5 ms) and well under the
 * frame budget. Recorded in `info()`, so a result file says whether its frames were padded.
 */
const FRAME_PAD_MS = 10;

function padFrame(t0) {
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
const VIEWS = {
  default(camera) {
    camera.home();
  },
  zoomedOut(camera, world) {
    const { width, height } = selectMap(world);
    camera.lookAt({ x: width / 2, y: height / 2 }, ZOOM_MIN);
  },
  panning(camera, world) {
    const { width, height } = selectMap(world);
    camera.lookAt({ x: width / 2, y: height / 2 }, 1);
    let key = 'right';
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
function enterView(camera, world, view) {
  const setView = VIEWS[view];
  if (setView === undefined) throw new Error(`unknown view '${view}'`);
  camera.releaseKeys();
  return setView(camera, world) ?? (() => {});
}

/**
 * One frame as `src/main.ts` runs it, fed exactly 1/60 s, plus the bench's top-up (untimed). Returns PHASES' stamps:
 * one before each phase and one after the last. The HUD phase includes the selection panel.
 * The minimap step (#262 §11 step 6) adds its update here as a phase of its own, between render and HUD, and the
 * judged tail (`nonRender` in `stats.mjs`) takes it in; the fog step times its pass inside render the same way.
 */
function runFrame(world, scenario, driver, { renderer, camera, input, hud, selectionPanel }) {
  const t0 = now();
  const { alpha, events } = driver.frame(DT);
  const t1 = now();
  const overlay = { ...input.update(world), placing: input.placing };
  const t2 = now();
  camera.update(DT);
  const t3 = now();
  renderer.render(world, { alpha, events, overlay, view: camera.view(), realTime: t0 / 1000 });
  const t4 = now();
  hud.update(selectHud(world), {
    placing: input.placing,
    costs: { tower: selectBuild(world, 'tower').cost, mine: selectBuild(world, 'mine').cost },
  });
  selectionPanel.update(selectSelection(world));
  const t5 = now();
  scenario.topUp(world, events);
  return [t0, t1, t2, t3, t4, t5];
}

/**
 * Counts draws per owner (`ownerOf`) into `owners` until the returned function is called: the main pass through
 * `Material.onBeforeRender`, which Three.js calls for every object it draws, and the shadow pass through
 * `Object3D.onBeforeShadow`. Hooked on the prototypes; nothing in `src/` overrides either of these two.
 */
function countOwners(owners) {
  const material = Object.getOwnPropertyDescriptor(Material.prototype, 'onBeforeRender');
  const shadow = Object.getOwnPropertyDescriptor(Object3D.prototype, 'onBeforeShadow');
  const add = (object) => {
    const owner = ownerOf(object);
    owners[owner] = (owners[owner] ?? 0) + 1;
  };
  Material.prototype.onBeforeRender = function counted(_renderer, _scene, _camera, _geometry, object) {
    add(object);
  };
  Object3D.prototype.onBeforeShadow = function counted() {
    add(this);
  };
  return () => {
    Object.defineProperty(Material.prototype, 'onBeforeRender', material);
    Object.defineProperty(Object3D.prototype, 'onBeforeShadow', shadow);
  };
}

window.__bench = {
  scenarios: Object.keys(SCENARIOS),

  info() {
    return {
      userAgent: navigator.userAgent,
      crossOriginIsolated: window.crossOriginIsolated,
      timerResolutionMs: timerResolution(),
      framePadMs: FRAME_PAD_MS,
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
  mount({ scenario: name = 'stress' } = {}) {
    const scenario = SCENARIOS[name];
    if (scenario === undefined) throw new Error(`unknown scenario '${name}'`);
    mountGame(scenario);
  },

  /** Builds and primes a `scenario` world for the next timed call; `speed` is queued for frame runs. */
  prepare({ scenario: name = 'stress', seed, speed = 1 } = {}) {
    const scenario = SCENARIOS[name];
    if (scenario === undefined) throw new Error(`unknown scenario '${name}'`);
    const world = scenario.create(seed ?? scenario.params.seed);
    for (let i = 0; i < PRIME_TICKS; i++) scenario.step(world);
    if (speed !== 1) enqueueCommand(world, { type: 'setSpeed', speed });
    prepared = { world, scenario };
  },

  /** Times `ticks` scenario steps (step + top-up). */
  sim({ ticks }) {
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
  simBreakdown({ ticks }) {
    const { world, scenario } = take();
    const totals = { ALWAYS_SYSTEMS: 0 };
    for (const system of GAMEPLAY_SYSTEMS) totals[system.name] = 0;
    totals.applyDeferred = 0;
    totals.topUp = 0;
    for (let i = 0; i < ticks; i++) {
      let t = now();
      world.runSystems(ALWAYS_SYSTEMS);
      let t2 = now();
      totals.ALWAYS_SYSTEMS += t2 - t;
      for (const system of GAMEPLAY_SYSTEMS) {
        t = t2;
        world.runSystems([system]);
        t2 = now();
        totals[system.name] += t2 - t;
      }
      world.applyDeferred();
      t = now();
      totals.applyDeferred += t - t2;
      scenario.topUp(world, selectEvents(world));
      totals.topUp += now() - t;
    }
    return totals;
  },

  /**
   * Full frames (sim, render, UI) as `src/main.ts` runs them, one per animation frame, each fed exactly 1/60 s of real
   * time so the number of steps per frame is deterministic (1 at ×1, 4 at ×4). Times the CPU side of each frame; the
   * GPU shows up only when it makes WebGL calls block. The pointer sits over the field, so input picks every frame.
   * `view` is a camera pass from VIEWS; the camera controller's `update` gets the same 1/60 s. `phases` holds each
   * frame's time per phase (PHASES), so tails can be judged without render, and every frame is padded to FRAME_PAD_MS
   * so the CPU's duty cycle doesn't depend on the code (#198).
   */
  async frames({ frames, warmup = 30, view = 'default' }) {
    const parts = mounted();
    const { world, scenario } = take();
    parts.holder.world = world;
    const moveView = enterView(parts.camera, world, view);
    const driver = createFixedStepDriver(world);
    const times = new Float64Array(frames);
    const intervals = new Float64Array(frames);
    const phases = Object.fromEntries(PHASES.map((phase) => [phase, new Float64Array(frames)]));
    let last = await nextFrame();
    for (let i = -warmup; i < frames; i++) {
      const stamp = await nextFrame();
      moveView();
      const stamps = runFrame(world, scenario, driver, parts);
      padFrame(stamps[0]);
      if (i >= 0) {
        times[i] = stamps.at(-1) - stamps[0];
        intervals[i] = stamp - last;
        for (const [p, phase] of PHASES.entries()) phases[phase][i] = stamps[p + 1] - stamps[p];
      }
      last = stamp;
    }
    parts.camera.releaseKeys();
    return {
      times: Array.from(times),
      intervals: Array.from(intervals),
      phases: Object.fromEntries(Object.entries(phases).map(([phase, ms]) => [phase, Array.from(ms)])),
      enemies: count(world, Enemy),
    };
  },

  /**
   * Render-side entity sync alone (`WorldView.update` into a detached scene, no WebGL), over `frames` frames at ×1.
   * Splits the frame's render phase into our scene-graph upkeep and Three.js/WebGL submission.
   */
  sceneSync({ frames }) {
    const { world, scenario } = take();
    const driver = createFixedStepDriver(world);
    const view = new WorldView(new Scene());
    const overlay = { hovered: null, ghost: null };
    let total = 0;
    for (let i = 0; i < frames; i++) {
      const { alpha, events } = driver.frame(DT);
      const t = now();
      view.update(world, { alpha, events, overlay });
      total += now() - t;
      scenario.topUp(world, events);
    }
    return { ms: total };
  },

  /**
   * WebGL calls, triangles and draws per owner (`ownerOf` in `draws.js`) per frame over `frames` frames in `view`,
   * shadow pass included. Not timed.
   */
  async drawStats({ frames = 30, view = 'default' }) {
    const parts = mounted();
    const { world, scenario } = take();
    parts.holder.world = world;
    const moveView = enterView(parts.camera, world, view);
    const driver = createFixedStepDriver(world);
    const counts = Object.fromEntries(GL_CALLS.map((name) => [name, 0]));
    const owners = {};
    let triangles = 0;
    const proto = WebGL2RenderingContext.prototype;
    const originals = GL_CALLS.map((name) => [name, proto[name]]);
    for (const [name, original] of originals) {
      const draw = DRAWS[name];
      proto[name] = function counted(...args) {
        counts[name]++;
        if (draw !== undefined) triangles += trianglesOf(this, ...draw(...args));
        return original.apply(this, args);
      };
    }
    const stopOwners = countOwners(owners);
    try {
      for (let i = 0; i < frames; i++) {
        await nextFrame();
        moveView();
        runFrame(world, scenario, driver, parts);
      }
    } finally {
      for (const [name, original] of originals) proto[name] = original;
      stopOwners();
      parts.camera.releaseKeys();
    }
    const perFrame = (record) => Object.fromEntries(Object.entries(record).map(([name, n]) => [name, n / frames]));
    return {
      perFrame: perFrame(counts),
      ownersPerFrame: perFrame(owners),
      trianglesPerFrame: triangles / frames,
      enemies: count(world, Enemy),
      projectiles: count(world, Projectile),
    };
  },
};

/**
 * The bench page. `run.mjs` builds it with Vite and drives `window.__bench` from Playwright.
 *
 * Every measurement is two calls: `prepare()` builds a fresh world of the chosen scenario (`stress.js`, `bigmap.js`) and
 * primes it, then a timed call runs on it. Profilers wrap only the timed call. Each run gets the same world, so runs are
 * identical; the JIT stays warm.
 */
import '../../../src/ui/styles.css';
import { Scene } from 'three';
import { defaultView } from '../../../src/cameraHolder.ts';
import { createFixedStepDriver } from '../../../src/driver.ts';
import { createRenderer } from '../../../src/render/index.ts';
import { WorldView } from '../../../src/render/worldView.ts';
import { Enemy, Projectile } from '../../../src/sim/components.ts';
import { DT, enqueueCommand, selectEvents, selectHud, serialize } from '../../../src/sim/index.ts';
import { ALWAYS_SYSTEMS, GAMEPLAY_SYSTEMS } from '../../../src/sim/systems/order.ts';
import { createHud, createInput } from '../../../src/ui/index.ts';
import { bigmap } from './bigmap.js';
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

/** Renderer, input and HUD, wired as in `src/main.ts`, created once per page. */
let game;
function mountGame() {
  if (game !== undefined) return game;
  const holder = { world: undefined };
  const send = (command) => enqueueCommand(holder.world, command);
  const renderer = createRenderer(document.querySelector('#game'));
  const input = createInput(renderer.canvas, { send, pick: (x, y) => renderer.pick(x, y) });
  const hud = createHud(document.querySelector('#ui'), { send, restart: () => {}, build: () => input.startPlacement() });
  game = { holder, renderer, input, hud };
  return game;
}

const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve));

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
 * Camera passes (#262 §9): what each frame does to the view before it runs, by name. Only `default` exists, the view
 * the renderer frames on a new world. The camera step (#262 §11 step 4) adds `zoomedOut` (`ZOOM_MIN`) and `panning`
 * (a pan every frame) here, and `run.mjs` runs `frames` once per pass.
 */
const VIEWS = { default: () => {} };

/**
 * One frame as `src/main.ts` runs it, fed exactly 1/60 s, plus the bench's top-up (untimed). Returns phase stamps.
 * The minimap step (#262 §11 step 6) adds its update here as a phase of its own, between render and HUD, and the
 * judged tail (`nonRender` in `stats.mjs`) takes it in; the fog step times its pass inside render the same way.
 */
function runFrame(world, scenario, driver, { renderer, input, hud }) {
  const t0 = now();
  const { alpha, events } = driver.frame(DT);
  const t1 = now();
  const overlay = input.update(world);
  const t2 = now();
  renderer.render(world, { alpha, events, overlay, view: defaultView(world) });
  const t3 = now();
  hud.update(selectHud(world), input.placing);
  const t4 = now();
  scenario.topUp(world, events);
  return [t0, t1, t2, t3, t4];
}

/** WebGL calls counted per frame by wrapping the context's prototype; only while `drawStats` runs. */
const GL_CALLS = ['drawElements', 'drawArrays', 'drawElementsInstanced', 'drawArraysInstanced', 'useProgram', 'bindVertexArray', 'bindTexture', 'bufferData', 'bufferSubData', 'uniformMatrix4fv', 'uniformMatrix3fv', 'uniform3fv', 'uniform4fv', 'uniform1f', 'uniform1i'];

/** The draw calls' `count` and `instanceCount` arguments, by method. */
const DRAWS = {
  drawElements: (mode, count) => [mode, count, 1],
  drawArrays: (mode, _first, count) => [mode, count, 1],
  drawElementsInstanced: (mode, count, _type, _offset, instances) => [mode, count, instances],
  drawArraysInstanced: (mode, _first, count, instances) => [mode, count, instances],
};

/**
 * Triangles one draw call draws, counted as Three.js counts `renderer.info.render.triangles` (`WebGLInfo.update`):
 * the renderer's `WebGLRenderer` is private to `src/render/`, so the bench counts the same thing at the context.
 */
function trianglesOf(gl, mode, count, instances) {
  if (mode === gl.TRIANGLES) return (count / 3) * instances;
  if (mode === gl.TRIANGLE_STRIP || mode === gl.TRIANGLE_FAN) return (count - 2) * instances;
  return 0;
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

  /** Mounts the canvas, HUD and input listeners, so the pointer can be put over the canvas before frames run. */
  mount() {
    mountGame();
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
   * `phases` holds each frame's time per phase (sim, input, render, hud), so tails can be judged without render, and
   * every frame is padded to FRAME_PAD_MS so the CPU's duty cycle doesn't depend on the code (#198).
   */
  async frames({ frames, warmup = 30, view = 'default' }) {
    const parts = mountGame();
    const { world, scenario } = take();
    const moveView = VIEWS[view];
    if (moveView === undefined) throw new Error(`unknown view '${view}'`);
    parts.holder.world = world;
    const driver = createFixedStepDriver(world);
    const times = new Float64Array(frames);
    const intervals = new Float64Array(frames);
    const phases = { sim: new Float64Array(frames), input: new Float64Array(frames), render: new Float64Array(frames), hud: new Float64Array(frames) };
    let last = await nextFrame();
    for (let i = -warmup; i < frames; i++) {
      const stamp = await nextFrame();
      moveView(parts, i);
      const [t0, t1, t2, t3, t4] = runFrame(world, scenario, driver, parts);
      padFrame(t0);
      if (i >= 0) {
        times[i] = t4 - t0;
        intervals[i] = stamp - last;
        phases.sim[i] = t1 - t0;
        phases.input[i] = t2 - t1;
        phases.render[i] = t3 - t2;
        phases.hud[i] = t4 - t3;
      }
      last = stamp;
    }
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

  /** WebGL calls and triangles per frame over `frames` frames, shadow pass included. Not timed. */
  async drawStats({ frames = 30 }) {
    const parts = mountGame();
    const { world, scenario } = take();
    parts.holder.world = world;
    const driver = createFixedStepDriver(world);
    const counts = Object.fromEntries(GL_CALLS.map((name) => [name, 0]));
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
    try {
      for (let i = 0; i < frames; i++) {
        await nextFrame();
        runFrame(world, scenario, driver, parts);
      }
    } finally {
      for (const [name, original] of originals) proto[name] = original;
    }
    return {
      perFrame: Object.fromEntries(Object.entries(counts).map(([name, n]) => [name, n / frames])),
      trianglesPerFrame: triangles / frames,
      enemies: count(world, Enemy),
      projectiles: count(world, Projectile),
    };
  },
};

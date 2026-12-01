#!/usr/bin/env node
/**
 * #278: capture a fixed scene list of the game, to compare SwiftShader (software WebGL) with a GPU render.
 *
 * Every capture uses commit 34dfb6479cb25e2969f0ba30402d2c85dba5f226, ?debug=1&seed=1, viewport 1280×720, device
 * scale 1 (2 for the *-4x crops: 2× per axis, so 4× the pixels of the same area).
 *
 * How to run (each machine runs this file unchanged):
 *
 *   git fetch origin && git switch --detach 34dfb6479cb25e2969f0ba30402d2c85dba5f226 && pnpm install
 *   pnpm build && pnpm exec vite preview --port <PORT> --strictPort      # in the background; Box1 4364, Box2 4365, Mac 4366
 *   pgrep -fa '[p]laywright'                                             # one Playwright run at a time: wait if busy
 *   node <path>/capture.mjs --out <DIR> --gpu off --port <PORT>          # SwiftShader
 *   node <path>/capture.mjs --out <DIR> --gpu on  --port <PORT>          # GPU (Mac: adds --use-angle=metal)
 *
 * Run it with the game checkout as the working directory: Playwright is resolved from there, so this file can live
 * anywhere (for example in a checkout of the screenshots/278 branch). Options: --out DIR (required), --gpu on|off
 * (required), --port N (default 4364), --host H (default localhost), --only a,b (scene names, for a quick look),
 * --headed.
 *
 * GPU on means the Chromium args of scripts/bench/run.mjs `launchOptions`. GPU off means none, so headless Chromium
 * falls back to SwiftShader. The run writes one PNG per scene and meta.json: the WebGL renderer string
 * (UNMASKED_RENDERER_WEBGL), the Chromium version, the platform, each scene's tick and time, and the total run time.
 *
 * Determinism: the page's requestAnimationFrame is fed a fake clock that never moves unless a scene lets it, so the
 * fixed-step driver runs no ticks on its own and its accumulator stays exactly where the script puts it. Static scenes
 * restart, pause and step to a fixed tick through the debug hook. Effects only play on events that reach the driver,
 * so effect scenes hook-step to a few ticks before the event, resume, and let the clock run exactly one tick per frame
 * (16.7 ms frames: a hair over 1/60 s, so each frame runs exactly one step) until the target tick, then freeze it.
 * Effects run on game time, so the same tick gives the same frame. The FPS/UPS readout is masked: it reads real time.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { arch, cpus, hostname, platform, release } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const { values: opts } = parseArgs({
  options: {
    out: { type: 'string' },
    gpu: { type: 'string' },
    port: { type: 'string', default: '4364' },
    host: { type: 'string', default: 'localhost' },
    only: { type: 'string' },
    headed: { type: 'boolean', default: false },
  },
});
if (opts.out === undefined) throw new Error('--out DIR is required');
if (opts.gpu !== 'on' && opts.gpu !== 'off') throw new Error('--gpu on|off is required');

const require = createRequire(join(process.cwd(), 'package.json'));
const playwright = await import(pathToFileURL(require.resolve('@playwright/test')).href);
const chromium = playwright.chromium ?? playwright.default.chromium;

const OUT = resolve(opts.out);
const GPU = opts.gpu === 'on';
const URL = `http://${opts.host}:${opts.port}/?debug=1&seed=1`;
const VIEWPORT = { width: 1280, height: 720 };
const COMMIT = '34dfb6479cb25e2969f0ba30402d2c85dba5f226';
/** Generous: SwiftShader frames are slow, and a screenshot waits for one. */
const TIMEOUT_MS = 120_000;

/** Seed 1 (see tests/e2e): the preset tower, a free tile inside the U, and a path tile on the east leg, empty at SCENE_TICK. */
const TOWER = { x: 6.5, y: 6.5 };
const FREE = { x: 9.5, y: 6.5 };
const PATH = { x: 12.5, y: 7.5 };
/** The first brute (8th spawn) enters around tick 700; by 820 it is on the top row with grunts around it. */
const SCENE_TICK = 820;
/** Where the debug-spawned deposit and mine stand: free grass inside the U, near the tower. */
const DEPOSIT = { x: 8.5, y: 5.5 };
const MINE = { x: 9.5, y: 7.5 };
/** Only effects-miss: a second tower on FREE, built at this tick. */
const SECOND_TOWER_TICK = 300;

// ---------------------------------------------------------------------------------------------------------------------
// Page helpers. Everything in the page goes through window.__game (the ?debug=1 hook).

/** Fake rAF clock: frames carry a time that only moves while `run` is set and the tick is below `stopAt`. */
function installClock() {
  const FRAME_MS = 16.7;
  const state = { run: false, stopAt: Infinity, clock: 0, realFrame: undefined };
  window.__capture = state;
  const raf = window.requestAnimationFrame.bind(window);
  window.requestAnimationFrame = (callback) =>
    raf((time) => {
      if (time !== state.realFrame) {
        state.realFrame = time;
        const tick = window.__game?.hud().tick ?? 0;
        if (state.run && tick < state.stopAt) state.clock += FRAME_MS;
      }
      callback(state.clock);
    });
}

const game = (page, fn, arg) =>
  page.evaluate(
    ([source, a]) => {
      const g = window.__game;
      if (g === undefined) throw new Error('no __game: is ?debug=1 in the URL?');
      return new Function('game', 'arg', `return (${source})(game, arg);`)(g, a);
    },
    [fn.toString(), arg],
  );

/**
 * Two real frames, so the renderer has drawn the current world and overlay. Finishes any CSS transition first (a HUD
 * button's state change), which would otherwise be caught at a time-dependent point.
 */
const nextFrames = (page) =>
  page.evaluate(() => {
    for (const animation of document.getAnimations()) {
      if (animation.effect?.getComputedTiming().endTime !== Infinity) animation.finish();
    }
    return new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done())));
  });

const screenOf = (page, { x, y }) => game(page, (g, p) => g.screenOf(p.x, p.y), { x, y });

/**
 * Restarts the seeded game, paused, at `tick`, with the mouse off the map and no placement. With `secondTower`, a second
 * tower is built on FREE through the Build button at SECOND_TOWER_TICK first (two towers overkill, so bolts miss).
 */
async function pausedAt(page, tick, { secondTower = false } = {}) {
  await page.keyboard.press('Escape');
  await page.mouse.move(2, VIEWPORT.height - 2);
  const restartAt = (t) =>
    game(
      page,
      (g, t) => {
        g.restart();
        g.pause();
        g.step(t - g.hud().tick);
      },
      t,
    );
  // The Build button keeps focus after a ghost scene; its focus style would leak into the next scene.
  await page.evaluate(() => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  });
  if (!secondTower) {
    await restartAt(tick);
  } else {
    if (tick < SECOND_TOWER_TICK) throw new Error(`second tower is built at tick ${SECOND_TOWER_TICK}, after ${tick}`);
    await restartAt(SECOND_TOWER_TICK);
    await nextFrames(page);
    await page.getByTestId('hud-build').click();
    const free = await screenOf(page, FREE);
    await page.mouse.click(free.clientX, free.clientY);
    await page.waitForFunction(() => window.__game.build().pending !== null, undefined, { timeout: TIMEOUT_MS });
    await page.mouse.move(2, VIEWPORT.height - 2);
    await game(page, (g, t) => g.step(t - g.hud().tick), tick);
  }
  await nextFrames(page);
  await nextFrames(page);
}

/** All living enemies from the world's plain-data snapshot. */
const enemies = (page) =>
  game(page, (g) => {
    const { components } = g.world.toJSON();
    const rows = (name) => new Map(components[name] ?? []);
    const positions = rows('Position');
    const progress = rows('PathProgress');
    return [...rows('Enemy')].map(([entity, data]) => ({
      entity,
      type: data.type,
      ...positions.get(entity),
      distance: progress.get(entity)?.distance,
    }));
  });

/** Every event of a fresh seeded game from `from` up to `to`, hook-stepped one tick at a time. */
async function scanEvents(page, from, to, setup) {
  await pausedAt(page, from, setup);
  return game(
    page,
    (g, n) => {
      const out = [];
      while (g.hud().tick < n) {
        g.step(1);
        const list = g.world.toJSON().singletons.Events?.list ?? [];
        for (const event of list) if (event.type !== 'pauseChanged') out.push(event);
      }
      return out;
    },
    to,
  );
}

/**
 * Restarts paused at `eventTick - lead`, then lets the driver run one tick per frame until `eventTick + age`, so the
 * event reaches the effects and they play on game time. Leaves the clock frozen there (unpaused, but no time passes).
 */
async function playTo(page, eventTick, age, { lead = 30, ...setup } = {}) {
  await pausedAt(page, eventTick - lead, setup);
  const target = eventTick + age;
  await page.evaluate((stopAt) => {
    const state = window.__capture;
    state.stopAt = stopAt;
    state.run = true;
    window.__game.resume();
  }, target);
  await page.waitForFunction((stopAt) => window.__game.hud().tick >= stopAt, target, { timeout: TIMEOUT_MS, polling: 50 });
  await page.evaluate(() => {
    window.__capture.run = false;
  });
  const tick = await game(page, (g) => g.hud().tick);
  if (tick !== target) throw new Error(`overshot: wanted tick ${target}, at ${tick}`);
  await nextFrames(page);
  await nextFrames(page);
}

/**
 * Spawns a model through the debug hook: an entity with Position and Renderable. The world binds each component name
 * to one definition object, so the real ones are taken from the world (the hook exposes no spawn of its own).
 */
const spawnModel = (page, assetId, { x, y }) =>
  game(
    page,
    (g, a) => {
      const defs = g.world.defsByName;
      const position = defs?.get('Position');
      const renderable = defs?.get('Renderable');
      if (position === undefined || renderable === undefined) throw new Error('component definitions not found on world');
      const entity = g.world.create();
      g.world.add(entity, position, { x: a.x, y: a.y });
      g.world.add(entity, renderable, { assetId: a.assetId });
      return entity;
    },
    { assetId, x, y },
  );

/** A CSS-pixel clip around client points, padded, kept inside the viewport. */
function clipAround(points, padX, padY) {
  const xs = points.map((p) => p.clientX);
  const ys = points.map((p) => p.clientY);
  const x = Math.max(0, Math.floor(Math.min(...xs) - padX));
  const y = Math.max(0, Math.floor(Math.min(...ys) - padY));
  const right = Math.min(VIEWPORT.width, Math.ceil(Math.max(...xs) + padX));
  const bottom = Math.min(VIEWPORT.height, Math.ceil(Math.max(...ys) + padY));
  return { x, y, width: right - x, height: bottom - y };
}

// ---------------------------------------------------------------------------------------------------------------------
// Scenes. Each gets a fresh page state from a restart; `scale` picks the browser context.

/** Filled in once per run by `findEvents`: the ticks effect scenes play to. */
const found = {};

async function findEvents(page) {
  const events = await scanEvents(page, 1, 3000);
  const kills = events.filter((e) => e.type === 'enemyKilled');
  const killed = new Set(kills.map((e) => `${e.entity}@${e.tick}`));
  const hit = events.find((e) => e.type === 'enemyHit' && !killed.has(`${e.entity}@${e.tick}`) && e.tick > 600);
  const kill = kills.find((e) => e.tick > 600);
  const missEvents = await scanEvents(page, SECOND_TOWER_TICK, 3000, { secondTower: true });
  const miss = missEvents.find((e) => e.type === 'projectileMissed');
  if (hit === undefined || kill === undefined || miss === undefined) {
    throw new Error(`seed 1 events not found: hit ${hit?.tick}, kill ${kill?.tick}, miss ${miss?.tick}`);
  }
  Object.assign(found, { hitTick: hit.tick, killTick: kill.tick, killSpot: { x: kill.x, y: kill.y }, missTick: miss.tick, missSpot: { x: miss.x, y: miss.y } });
}

/** Tick of the first spawn after tick 600: the first tick a new Enemy entity exists. */
async function spawnTick(page) {
  await pausedAt(page, 600);
  return game(page, (g) => {
    const ids = () => (g.world.toJSON().components.Enemy ?? []).map(([entity]) => entity);
    const before = new Set(ids());
    for (let i = 0; i < 200; i++) {
      g.step(1);
      if (ids().some((id) => !before.has(id))) return g.hud().tick;
    }
    throw new Error('no spawn within 200 ticks of 600');
  });
}

const SCENES = [
  {
    name: 'game-default',
    what: `Default zoom at tick ${SCENE_TICK}: tower, grunts, the first brute, health bars, shadows, path`,
    async run(page) {
      await pausedAt(page, SCENE_TICK);
      return { tick: SCENE_TICK };
    },
  },
  {
    name: 'tower-brute-4x',
    what: `Device scale 2 crop of the tower and the first brute at tick ${SCENE_TICK}: edges, outlines, shadows`,
    scale: 2,
    async run(page) {
      await pausedAt(page, SCENE_TICK);
      const brute = (await enemies(page)).find((e) => e.type === 'brute');
      if (brute === undefined) throw new Error(`no brute at tick ${SCENE_TICK}`);
      const points = [await screenOf(page, TOWER), await screenOf(page, brute)];
      return { tick: SCENE_TICK, clip: clipAround(points, 70, 70) };
    },
  },
  {
    name: 'tower-selected',
    what: `Tower selected at tick ${SCENE_TICK}: outline and range circle`,
    async run(page) {
      await pausedAt(page, SCENE_TICK);
      const tower = await screenOf(page, TOWER);
      await page.mouse.click(tower.clientX, tower.clientY);
      await page.mouse.move(2, VIEWPORT.height - 2);
      await page.waitForFunction(() => window.__game.selection() !== null, undefined, { timeout: TIMEOUT_MS });
      await nextFrames(page);
      return { tick: SCENE_TICK };
    },
  },
  {
    name: 'enemy-selected',
    what: `First brute selected at tick ${SCENE_TICK}: outline and selection panel`,
    async run(page) {
      await pausedAt(page, SCENE_TICK);
      const brute = (await enemies(page)).find((e) => e.type === 'brute');
      if (brute === undefined) throw new Error(`no brute at tick ${SCENE_TICK}`);
      const point = await screenOf(page, brute);
      await page.mouse.click(point.clientX, point.clientY);
      await page.mouse.move(2, VIEWPORT.height - 2);
      await page.waitForFunction((e) => window.__game.selection()?.entity === e, brute.entity, { timeout: TIMEOUT_MS });
      await nextFrames(page);
      return { tick: SCENE_TICK };
    },
  },
  {
    name: 'ghost-valid',
    what: `Placement ghost on a free tile (${FREE.x}, ${FREE.y}) at tick ${SCENE_TICK}`,
    async run(page) {
      await pausedAt(page, SCENE_TICK);
      await page.getByTestId('hud-build').click();
      const free = await screenOf(page, FREE);
      await page.mouse.move(free.clientX, free.clientY);
      await nextFrames(page);
      await nextFrames(page);
      return { tick: SCENE_TICK };
    },
  },
  {
    name: 'ghost-blocked',
    what: `Placement ghost blocked on a path tile (${PATH.x}, ${PATH.y}) at tick ${SCENE_TICK}`,
    async run(page) {
      await pausedAt(page, SCENE_TICK);
      await page.getByTestId('hud-build').click();
      const path = await screenOf(page, PATH);
      await page.mouse.move(path.clientX, path.clientY);
      await nextFrames(page);
      await nextFrames(page);
      return { tick: SCENE_TICK };
    },
  },
  {
    name: 'spawn-fade',
    what: 'An enemy mid spawn fade: 12 ticks after the first spawn past tick 600',
    async run(page) {
      const tick = (await spawnTick(page)) + 12;
      await pausedAt(page, tick);
      return { tick };
    },
  },
  {
    name: 'effects-hit',
    what: 'A non-killing hit after tick 600, 3 ticks on: hit spark and damage number',
    async run(page) {
      await playTo(page, found.hitTick, 3);
      return { tick: found.hitTick + 3, eventTick: found.hitTick };
    },
  },
  {
    name: 'effects-kill',
    what: 'The first kill after tick 600, 5 ticks on: death, killing hit spark, damage number and gold text',
    async run(page) {
      await playTo(page, found.killTick, 5);
      return { tick: found.killTick + 5, eventTick: found.killTick };
    },
  },
  {
    name: 'effects-kill-4x',
    what: 'Device scale 2 crop of effects-kill around the kill spot: text (Lilita One) and particles',
    scale: 2,
    async run(page) {
      await playTo(page, found.killTick, 5);
      const point = await screenOf(page, found.killSpot);
      return { tick: found.killTick + 5, eventTick: found.killTick, clip: clipAround([point], 140, 110) };
    },
  },
  {
    name: 'effects-text-late',
    what: 'The same kill, 24 ticks on: damage and gold text risen and fading, death puff',
    async run(page) {
      await playTo(page, found.killTick, 24);
      return { tick: found.killTick + 24, eventTick: found.killTick };
    },
  },
  {
    name: 'effects-miss',
    what: `The first missed bolt with a second tower built on (${FREE.x}, ${FREE.y}) at tick 300, 9 ticks on: dropped bolt and dust puff`,
    async run(page) {
      await playTo(page, found.missTick, 9, { secondTower: true });
      return { tick: found.missTick + 9, eventTick: found.missTick };
    },
  },
  {
    name: 'effects-miss-4x',
    what: 'Device scale 2 crop of effects-miss around the landing point: dust puff and embers',
    scale: 2,
    async run(page) {
      await playTo(page, found.missTick, 9, { secondTower: true });
      const point = await screenOf(page, found.missSpot);
      return { tick: found.missTick + 9, eventTick: found.missTick, clip: clipAround([point], 140, 110) };
    },
  },
  {
    name: 'deposit-mine',
    what: `deposit.gold at (${DEPOSIT.x}, ${DEPOSIT.y}) and mine.gold on a deposit at (${MINE.x}, ${MINE.y}), spawned through the debug hook, tick ${SCENE_TICK}`,
    async run(page) {
      await pausedAt(page, SCENE_TICK);
      await spawnModels(page);
      return { tick: SCENE_TICK };
    },
  },
  {
    name: 'deposit-mine-4x',
    what: 'Device scale 2 crop of deposit-mine',
    scale: 2,
    async run(page) {
      await pausedAt(page, SCENE_TICK);
      await spawnModels(page);
      const points = [await screenOf(page, DEPOSIT), await screenOf(page, MINE)];
      return { tick: SCENE_TICK, clip: clipAround(points, 80, 90) };
    },
  },
];

async function spawnModels(page) {
  await spawnModel(page, 'deposit.gold', DEPOSIT);
  await spawnModel(page, 'deposit.gold', MINE);
  await spawnModel(page, 'mine.gold', MINE);
  await nextFrames(page);
  await nextFrames(page);
}

// ---------------------------------------------------------------------------------------------------------------------

async function openPage(browser, scale) {
  const context = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: scale });
  const page = await context.newPage();
  page.setDefaultTimeout(TIMEOUT_MS);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error' || message.type() === 'warning') errors.push(`${message.type()}: ${message.text()}`);
  });
  await page.addInitScript(installClock);
  await page.goto(URL);
  await page.waitForFunction(() => window.__game !== undefined && document.querySelector('#game canvas') !== null);
  await page.evaluate(() => document.fonts.ready);
  await nextFrames(page);
  return { context, page, errors };
}

const webglInfo = (page) =>
  page.evaluate(() => {
    const gl = document.createElement('canvas').getContext('webgl2');
    if (gl === null) return { renderer: 'no webgl2', vendor: '' };
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    return {
      renderer: ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
      vendor: ext ? gl.getParameter(ext.UNMASKED_VENDOR_WEBGL) : gl.getParameter(gl.VENDOR),
      antialias: document.querySelector('#game canvas')?.getContext('webgl2')?.getContextAttributes()?.antialias ?? null,
      lilitaOne: document.fonts.check('16px "Lilita One"'),
    };
  });

async function main() {
  const only = opts.only === undefined ? undefined : new Set(opts.only.split(','));
  const scenes = SCENES.filter((scene) => only === undefined || only.has(scene.name));
  mkdirSync(OUT, { recursive: true });
  const args = GPU ? ['--enable-gpu', '--ignore-gpu-blocklist', ...(process.platform === 'darwin' ? ['--use-angle=metal'] : [])] : [];
  const started = Date.now();
  const browser = await chromium.launch({ headless: !opts.headed, args });
  const meta = {
    issue: 278,
    commit: COMMIT,
    url: URL,
    gpu: GPU,
    chromiumArgs: args,
    chromium: browser.version(),
    machine: { hostname: hostname(), platform: platform(), release: release(), arch: arch(), cpu: cpus()[0]?.model ?? '' },
    viewport: VIEWPORT,
    date: new Date().toISOString(),
    scenes: [],
  };
  try {
    const pages = new Map();
    const pageFor = async (scale) => {
      if (!pages.has(scale)) pages.set(scale, await openPage(browser, scale));
      return pages.get(scale);
    };
    const first = await pageFor(1);
    Object.assign(meta, { webgl: await webglInfo(first.page) });
    console.log(`Chromium ${meta.chromium}, GPU ${GPU ? 'on' : 'off'}: ${meta.webgl.renderer}`);
    const scanStart = Date.now();
    await findEvents(first.page);
    meta.events = { ...found, secondTowerTick: SECOND_TOWER_TICK, scanSeconds: (Date.now() - scanStart) / 1000 };
    console.log(`events: hit ${found.hitTick}, kill ${found.killTick}, miss ${found.missTick}`);

    for (const scene of scenes) {
      const scale = scene.scale ?? 1;
      const { page, errors } = await pageFor(scale);
      const sceneStart = Date.now();
      errors.length = 0;
      const result = await scene.run(page);
      const file = `${scene.name}.png`;
      await page.screenshot({
        path: join(OUT, file),
        clip: result.clip,
        mask: [page.getByTestId('perf')],
        animations: 'disabled',
        caret: 'hide',
        timeout: TIMEOUT_MS,
      });
      const seconds = (Date.now() - sceneStart) / 1000;
      meta.scenes.push({ name: scene.name, file, what: scene.what, scale, ...result, seconds, errors: [...errors] });
      console.log(`${scene.name}: tick ${result.tick}, ${seconds.toFixed(1)} s${errors.length ? `, errors: ${errors.join(' | ')}` : ''}`);
    }
    for (const { context } of pages.values()) await context.close();
  } finally {
    await browser.close();
  }
  meta.runSeconds = (Date.now() - started) / 1000;
  writeFileSync(join(OUT, 'meta.json'), `${JSON.stringify(meta, null, 2)}\n`);
  console.log(`${scenes.length} scenes in ${meta.runSeconds.toFixed(1)} s -> ${OUT}`);
}

await main();

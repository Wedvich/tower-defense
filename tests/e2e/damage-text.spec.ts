import { expect, test, type Page } from '@playwright/test';
import { Color } from 'three';
import type {} from '../../src/debug.ts';
import { DAMAGE_TEXT_SECONDS, DIGITS } from '../../src/render/effects/damageText.ts';
import { PALETTE } from '../../src/render/models/palette.ts';
import { TICK_RATE } from '../../src/sim/index.ts';

/**
 * #87: floating damage numbers on `enemyHit`. Every hit deals 5 (`TOWER_DAMAGE`), and with ?seed=1 the first
 * grunt takes its first hit just after tick 200 and dies to the second 51 ticks later, so at most one number is on
 * screen at a time.
 *
 * Damage numbers and the kill's gold text (#208) are the only draws without a depth test. They share digit geometry
 * (a grunt's "+2" fill has as many vertices as a 5), so the probe tells them apart by the material colour Three.js
 * last uploaded to the bound program's `diffuse` uniform: white damage fills, gold and dark gold gold text, and the
 * outline colour both share. A damage fill with the digit `5`'s vertex count is a 5. The probe feeds the game a steady 60 fps clock, one frame per real
 * frame, so game time per frame is the same on a loaded CI runner as on a fast laptop.
 */
const FIVE_VERTICES = DIGITS[5]?.fill.getAttribute('position').count ?? 0;
/** `diffuse` as Three.js uploads it: linear RGB. */
const linear = (hex: number): readonly number[] => new Color(hex).toArray();
const COLORS = {
  damage: linear(0xffffff),
  gold: linear(PALETTE.gold),
  goldAccent: linear(PALETTE.goldDark),
  outline: linear(PALETTE.healthFrame),
} as const;
const LIFETIME_TICKS = DAMAGE_TEXT_SECONDS * TICK_RATE;
const FRAME_MS = 1000 / 60;
/** Hook steps to here from a restart: just before the first hit, so the run itself stays short. */
const FIRST_HIT_SOON = 180;
const PAUSED_FRAMES = 30;

interface DamageFrame {
  readonly tick: number;
  readonly paused: boolean;
  readonly kills: number;
  /** Damage numbers showing `5` drawn this frame. */
  readonly fives: number;
  /** Damage-number digit fills, 5 or not. */
  readonly damageFills: number;
  /** Gold-text fills: "+", digits and coin. */
  readonly goldFills: number;
  /** Gold-text coin stamps, drawn on the coin without an outline of their own. */
  readonly goldAccents: number;
  /** Outlines, damage number and gold text alike. */
  readonly outlines: number;
  /** Every draw without a depth test. */
  readonly overlays: number;
  readonly hash: number | undefined;
}

type PauseWhen = { readonly age: number } | 'kill';

interface Probe {
  frames: DamageFrame[];
  /** Hash every frame's pixels. */
  hashing: boolean;
  /** Pause right after the first frame whose damage number has been on screen `age` ticks, or that has a kill. */
  pauseWhen: PauseWhen | undefined;
  /** Index of the first frame recorded after the probe paused. */
  pausedAt: number | undefined;
}

declare global {
  interface Window {
    __damageProbe?: Probe;
  }
}

/** Wraps rAF and WebGL draws so each game frame records its tick and the damage numbers it drew. */
async function installProbe(page: Page): Promise<void> {
  await page.addInitScript(
    ({ fiveVertices, frameMs, colors }) => {
      const probe: Probe = { frames: [], hashing: false, pauseWhen: undefined, pausedAt: undefined };
      window.__damageProbe = probe;
      let draws = 0;
      let fives = 0;
      let damageFills = 0;
      let goldFills = 0;
      let goldAccents = 0;
      let outlines = 0;
      let overlays = 0;
      let shownSince: number | undefined;

      // Track each program's `diffuse` uniform as it is set; Three.js only uploads it when it changes.
      const gl = WebGL2RenderingContext.prototype;
      const diffuseOf = new WeakMap<WebGLProgram, WebGLUniformLocation>();
      const valueOf = new WeakMap<WebGLUniformLocation, readonly number[]>();
      let program: WebGLProgram | null = null;
      const getUniformLocation = gl.getUniformLocation;
      gl.getUniformLocation = function (target, name) {
        const location = getUniformLocation.call(this, target, name);
        if (name === 'diffuse' && location !== null) diffuseOf.set(target, location);
        return location;
      };
      const useProgram = gl.useProgram;
      gl.useProgram = function (target) {
        program = target;
        useProgram.call(this, target);
      };
      const uniform3f = gl.uniform3f;
      gl.uniform3f = function (location, x, y, z) {
        if (location !== null) valueOf.set(location, [x, y, z]);
        uniform3f.call(this, location, x, y, z);
      };
      const uniform3fv = gl.uniform3fv;
      gl.uniform3fv = function (location: WebGLUniformLocation | null, data: Float32List, ...rest: [number?, number?]) {
        if (location !== null) valueOf.set(location, Array.from(data).slice(0, 3));
        uniform3fv.call(this, location, data, ...rest);
      };
      const isColor = (value: readonly number[] | undefined, color: readonly number[]): boolean =>
        value !== undefined && color.every((channel, i) => Math.abs(channel - (value[i] ?? NaN)) < 1e-6);
      const overlay = (context: WebGL2RenderingContext, count: number): void => {
        if (context.isEnabled(context.DEPTH_TEST)) return;
        overlays++;
        const location = program === null ? undefined : diffuseOf.get(program);
        const color = location === undefined ? undefined : valueOf.get(location);
        if (isColor(color, colors.damage)) {
          damageFills++;
          if (count === fiveVertices) fives++;
        } else if (isColor(color, colors.gold)) goldFills++;
        else if (isColor(color, colors.goldAccent)) goldAccents++;
        else if (isColor(color, colors.outline)) outlines++;
      };
      const drawArrays = gl.drawArrays;
      gl.drawArrays = function (mode, first, count) {
        draws++;
        overlay(this, count);
        drawArrays.call(this, mode, first, count);
      };
      const drawElements = gl.drawElements;
      gl.drawElements = function (mode, count, type, offset) {
        draws++;
        overlay(this, count);
        drawElements.call(this, mode, count, type, offset);
      };
      const hashPixels = (context: WebGL2RenderingContext): number => {
        const pixels = new Uint8Array(context.drawingBufferWidth * context.drawingBufferHeight * 4);
        context.readPixels(0, 0, context.drawingBufferWidth, context.drawingBufferHeight, context.RGBA, context.UNSIGNED_BYTE, pixels);
        let hash = 2166136261;
        for (const word of new Uint32Array(pixels.buffer)) hash = Math.imul(hash ^ word, 16777619);
        return hash >>> 0;
      };
      const shouldPause = (when: PauseWhen, tick: number, kills: number): boolean =>
        when === 'kill' ? kills > 0 : shownSince !== undefined && tick - shownSince >= when.age;
      // Every callback in one real frame sees the same time; each real frame is 1/60 s later than the last.
      let realFrame: number | undefined;
      let clock = 0;
      const raf = window.requestAnimationFrame.bind(window);
      window.requestAnimationFrame = (callback) =>
        raf((time) => {
          if (time !== realFrame) {
            realFrame = time;
            clock += frameMs;
          }
          draws = 0;
          fives = 0;
          damageFills = 0;
          goldFills = 0;
          goldAccents = 0;
          outlines = 0;
          overlays = 0;
          callback(clock);
          // Other rAF users (the FPS readout) draw nothing; only the game's frames count.
          const hud = window.__game?.hud();
          if (draws === 0 || hud === undefined) return;
          // getContext hands back the game's existing context; read back in the same task as the render.
          const canvas = probe.hashing ? document.querySelector('#game canvas') : null;
          const context = canvas instanceof HTMLCanvasElement ? canvas.getContext('webgl2') : null;
          const hash = context === null ? undefined : hashPixels(context);
          probe.frames.push({
            tick: hud.tick,
            paused: hud.paused,
            kills: hud.kills,
            fives,
            damageFills,
            goldFills,
            goldAccents,
            outlines,
            overlays,
            hash,
          });
          shownSince = fives === 0 ? undefined : (shownSince ?? hud.tick);
          if (probe.pauseWhen === undefined || hud.paused || !shouldPause(probe.pauseWhen, hud.tick, hud.kills)) return;
          probe.pauseWhen = undefined;
          window.__game?.pause();
          probe.pausedAt = probe.frames.length;
        });
    },
    { fiveVertices: FIVE_VERTICES, frameMs: FRAME_MS, colors: COLORS },
  );
}

const readProbe = (page: Page): Promise<Probe> =>
  page.evaluate(() => {
    if (window.__damageProbe === undefined) throw new Error('no probe');
    return window.__damageProbe;
  });

/** Restarts at `speed`, steps to just before the first hit and lets the game run, recording from there. */
async function startGame(page: Page, speed: number, pauseWhen?: PauseWhen): Promise<void> {
  await installProbe(page);
  await page.goto('/?debug=1&seed=1');
  await page.waitForFunction(() => window.__game !== undefined && (window.__damageProbe?.frames.length ?? 0) > 0);
  await page.evaluate(
    ({ s, from, when }) => {
      const game = window.__game;
      const probe = window.__damageProbe;
      if (game === undefined || probe === undefined) throw new Error('no __game');
      game.restart();
      game.pause();
      game.setSpeed(s);
      game.step(from - game.hud().tick);
      probe.frames = [];
      probe.pauseWhen = when;
      game.resume();
    },
    { s: speed, from: FIRST_HIT_SOON, when: pauseWhen },
  );
}

const waitForPause = (page: Page, frames = 1): Promise<unknown> =>
  page.waitForFunction((count) => {
    const probe = window.__damageProbe;
    return probe?.pausedAt !== undefined && probe.frames.length >= probe.pausedAt + count;
  }, frames);

/** Waits for the next game frame drawn after now. */
const nextFrame = (page: Page): Promise<unknown> =>
  page.evaluate(async () => {
    const count = window.__damageProbe?.frames.length ?? 0;
    while ((window.__damageProbe?.frames.length ?? 0) <= count) await new Promise((resolve) => requestAnimationFrame(resolve));
  });

interface Span {
  readonly firstTick: number;
  readonly lastTick: number;
  readonly frames: number;
}

/** Runs of consecutive unpaused frames showing a damage number; one still on screen when recording ended is left out. */
function spans(frames: readonly DamageFrame[]): Span[] {
  const result: Span[] = [];
  let run: DamageFrame[] = [];
  for (const frame of frames) {
    if (frame.paused) continue;
    if (frame.fives > 0) {
      run.push(frame);
      continue;
    }
    const first = run[0];
    const last = run.at(-1);
    if (first !== undefined && last !== undefined) result.push({ firstTick: first.tick, lastTick: last.tick, frames: run.length });
    run = [];
  }
  return result;
}

/** On screen from the frame that runs its hit to the last frame before it is LIFETIME_TICKS old, give or take a frame. */
function expectLifetime(span: Span | undefined, ticksPerFrame: number): void {
  expect(span, 'a damage number came and went').toBeDefined();
  const ticks = (span?.lastTick ?? 0) - (span?.firstTick ?? 0);
  expect(ticks).toBeGreaterThanOrEqual(LIFETIME_TICKS - 2 * ticksPerFrame);
  expect(ticks).toBeLessThanOrEqual(LIFETIME_TICKS);
}

test('each hit shows a 5 for about 0.8 s at ×1, the killing hit too', async ({ page }) => {
  expect(FIVE_VERTICES, 'digit 5 geometry found').toBeGreaterThan(0);
  await startGame(page, 1);
  await page.waitForFunction((lifetime) => {
    const frames = window.__damageProbe?.frames ?? [];
    const kill = frames.findIndex((frame) => frame.kills > 0);
    return kill >= 0 && frames.length > kill + lifetime + 5;
  }, LIFETIME_TICKS);
  const { frames } = await readProbe(page);

  expect(Math.max(...frames.map((frame) => frame.fives)), 'one number at a time with ?seed=1').toBe(1);
  expect(frames.every((frame) => frame.damageFills === frame.fives), 'damage numbers show only 5s').toBe(true);
  const accounted = (frame: DamageFrame): boolean =>
    frame.outlines === frame.fives + frame.goldFills && frame.overlays === frame.outlines + frame.fives + frame.goldFills + frame.goldAccents;
  expect(frames.every(accounted), 'one-digit 5s and gold text, each fill with its outline, and nothing else over everything').toBe(true);
  expect(
    frames.some((frame) => frame.goldFills > 0),
    'gold text for the kill, drawn and told apart from damage numbers',
  ).toBe(true);

  const [firstHit, killingHit] = spans(frames);
  expectLifetime(firstHit, 1);
  expectLifetime(killingHit, 1);
  expect(firstHit?.frames, 'about 48 frames: 0.8 s at 60 fps').toBeGreaterThanOrEqual(LIFETIME_TICKS - 2);
  const killTick = frames.find((frame) => frame.kills > 0)?.tick ?? 0;
  // The grunt is gone from killTick on; its killing hit's number stays the full lifetime.
  expect(killingHit?.firstTick).toBe(killTick);
});

test('a damage number freezes on pause, pixel for pixel, and carries on after resume', async ({ page }) => {
  await startGame(page, 1, { age: 20 });
  await page.evaluate(() => {
    if (window.__damageProbe !== undefined) window.__damageProbe.hashing = true;
  });
  await waitForPause(page, PAUSED_FRAMES);
  await page.screenshot({ path: 'test-results/damage-text-paused.png' });
  const { frames, pausedAt } = await readProbe(page);
  if (pausedAt === undefined) throw new Error('probe never paused');

  const paused = frames.slice(pausedAt, pausedAt + PAUSED_FRAMES);
  expect(paused.every((frame) => frame.paused)).toBe(true);
  expect(paused.map((frame) => frame.fives), 'number stays on screen while paused').not.toContain(0);
  expect(paused[0]?.hash, 'canvas read back').toEqual(expect.any(Number));
  expect(new Set(paused.map((frame) => frame.hash)).size, 'paused frames are pixel-identical').toBe(1);

  const resumeIndex = await page.evaluate(() => {
    const probe = window.__damageProbe;
    if (probe === undefined) throw new Error('no probe');
    probe.hashing = false;
    window.__game?.resume();
    return probe.frames.length;
  });
  await page.waitForFunction((from) => window.__damageProbe?.frames.slice(from).some((frame) => frame.fives === 0) ?? false, resumeIndex);
  const all = (await readProbe(page)).frames;
  expect(all.slice(resumeIndex).find((frame) => !frame.paused)?.fives, 'still on screen after resume').toBe(1);
  // Paused frames are skipped, so the one span runs across the pause: the same game time as without one.
  const [span] = spans(all);
  expect(span?.lastTick).toBeGreaterThan(paused[0]?.tick ?? Infinity);
  expectLifetime(span, 1);
});

test('at ×4 a damage number lasts the same game time in a quarter of the frames', async ({ page }) => {
  await startGame(page, 4);
  await page.waitForFunction((until) => (window.__damageProbe?.frames.at(-1)?.tick ?? 0) > until, FIRST_HIT_SOON + 200);
  const [first] = spans((await readProbe(page)).frames);
  expectLifetime(first, 4);
  // About 12 frames, or 0.2 s at 60 fps, against about 48 at ×1.
  expect(first?.frames).toBeGreaterThanOrEqual(LIFETIME_TICKS / 4 - 2);
  expect(first?.frames).toBeLessThanOrEqual(LIFETIME_TICKS / 4);
});

for (const via of ['button', 'debug hook'] as const) {
  test(`restart from the ${via} leaves no damage number behind`, async ({ page }) => {
    await startGame(page, 1, { age: 10 });
    await waitForPause(page);
    const before = await readProbe(page);
    expect(before.frames.at(-1)?.fives, 'number on screen before restart').toBe(1);

    if (via === 'button') await page.getByTestId('hud-restart').click();
    else await page.evaluate(() => window.__game?.restart());
    await page.waitForFunction(() => (window.__damageProbe?.frames.at(-1)?.tick ?? Infinity) < 60);
    await page.screenshot({ path: `test-results/damage-text-restart-${via.replace(' ', '-')}.png` });
    // The old game stays paused past tick 200 until the restart lands, so earlier ticks are the new game's.
    const after = (await readProbe(page)).frames.slice(before.frames.length).filter((frame) => frame.tick < 60);
    expect(after[0]?.tick, 'first frame of the new game').toBeLessThanOrEqual(2);
    expect(after.map((frame) => frame.overlays).filter((count) => count > 0), 'no damage number after restart').toEqual([]);
  });
}

test('screenshots: a damage number rising and fading, and the killing hit', async ({ page }) => {
  await startGame(page, 1, { age: 0 });
  await waitForPause(page);
  // Hook steps advance game time, so the paused number ages with them.
  for (let age = 0; age < LIFETIME_TICKS; age += 8) {
    if (age > 0) {
      await page.evaluate(() => window.__game?.step(8));
      await nextFrame(page);
    }
    await page.screenshot({ path: `test-results/damage-text-age-${String(age).padStart(2, '0')}.png` });
  }
  await page.evaluate(() => {
    const probe = window.__damageProbe;
    if (probe === undefined) throw new Error('no probe');
    probe.pausedAt = undefined;
    probe.pauseWhen = 'kill';
    window.__game?.resume();
  });
  await waitForPause(page);
  await page.screenshot({ path: 'test-results/damage-text-killing-hit.png' });
  expect((await readProbe(page)).frames.at(-1)?.fives, 'killing hit number on screen').toBe(1);
});

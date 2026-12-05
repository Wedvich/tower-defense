import { expect, type Page } from '@playwright/test';
import type {} from '../../src/debug.ts';
import { TICK_RATE } from '../../src/sim/index.ts';
import { parkMouse } from './mouse.ts';

/**
 * Probe for the world text (#240): `effect.damageText` and `effect.goldText`. Each label is one mesh drawn with one
 * `drawElements`, without a depth test, at render order 10, so it comes after every depth-tested draw. A glyph is an
 * outline quad and a fill quad, 6 indices each: an n-digit damage number draws 12n indices and a gold label ("● N")
 * 12(n + 1). Both kinds have a white `diffuse` (the colour is in vertex colours), so the probe tells them apart by
 * index count. With ?seed=1 every hit deals 5, so damage labels are one digit (12) and a grunt's "● 2" is 24.
 *
 * The probe feeds the game a steady 60 fps clock, one frame per real frame, so game time per frame is the same on a
 * loaded CI runner as on a fast laptop.
 *
 * Two labels of one kind can overlap or follow each other with no frame between them (seed 1's first grunt takes its two
 * hits 44 ticks apart since #448, 4 short of a damage number's lifetime), so counts alone can merge them. Each label is its own pooled
 * mesh with its own geometry, so the probe also keys every label draw by its vertex array object: `labelSpans` follows
 * each label on its own.
 *
 * Real frames on purpose (#368): labels start on the frame of their event's tick, which a hook step's events miss, since
 * they reach the next frame late, after a jump in game time. Their lifetime is counted in frames. Frame cost changes how
 * long a test takes, not what it sees.
 */
export const INDICES_PER_GLYPH = 12;
export const DAMAGE_INDICES = INDICES_PER_GLYPH;
export const goldIndices = (bounty: number): number => INDICES_PER_GLYPH * (String(bounty).length + 1);
/**
 * A hair over 1/60 s (1 ns). The game takes each frame's time as the difference of two summed clock values, and at
 * exactly 1000 / 60 rounding leaves some frames a hair short of a tick: the loop steps 0 ticks there and 2 on a later
 * frame. Game time (tick + alpha) still runs evenly, so a label shows its full 47 frames, but when only the 0 falls
 * inside its life its tick span reads one short (45, #449). Which frames do that depends on how many real frames ran
 * before the test resumed, so it came and went with the runner. The extra nanosecond makes the remainder grow, never
 * shrink, so every frame steps exactly one tick per ×1 and spans are the same on every machine.
 */
const FRAME_MS = 1000 / 60 + 1e-6;
/** Hook steps to here from a restart: just before the first hit (tick 916 since #455), so runs stay short. */
const FIRST_HIT_SOON = 860;

export interface TextFrame {
  readonly tick: number;
  readonly paused: boolean;
  readonly kills: number;
  readonly gold: number;
  /** Index count of every draw without a depth test this frame, in draw order: one per label. */
  readonly labels: readonly number[];
  /** Key of each label's mesh (its vertex array object), parallel to `labels`: the same for as long as one label shows. */
  readonly keys: readonly number[];
  /** A depth-tested draw came after a label this frame. */
  readonly drawnUnder: boolean;
  readonly hash: number | undefined;
}

export type PauseWhen = { readonly damageAge: number } | 'kill';

export interface Probe {
  frames: TextFrame[];
  /** Hash every frame's pixels. */
  hashing: boolean;
  /** Pause right after the first frame whose damage number has been on screen `damageAge` ticks, or that has a kill. */
  pauseWhen: PauseWhen | undefined;
  /** Index of the first frame recorded after the probe paused. */
  pausedAt: number | undefined;
}

declare global {
  interface Window {
    __textProbe?: Probe;
  }
}

/**
 * The draw calls the probe patches, typed as functions that take the context as `this`: lib.dom declares them as
 * methods, so saving one unbound reads as a `this` bug, but the probe calls the saved one with `.call(this, …)`.
 */
interface DrawCalls {
  drawArrays: (this: WebGL2RenderingContext, ...args: Parameters<WebGL2RenderingContext['drawArrays']>) => void;
  drawElements: (this: WebGL2RenderingContext, ...args: Parameters<WebGL2RenderingContext['drawElements']>) => void;
}

export const damageLabels = (frame: TextFrame): number => frame.labels.filter((count) => count === DAMAGE_INDICES).length;

/** Wraps rAF and WebGL draws so each game frame records its tick and the labels it drew. */
async function installProbe(page: Page): Promise<void> {
  await page.addInitScript(
    ({ damageIndices, frameMs }) => {
      const probe: Probe = { frames: [], hashing: false, pauseWhen: undefined, pausedAt: undefined };
      window.__textProbe = probe;
      let draws = 0;
      let labels: number[] = [];
      let keys: number[] = [];
      const meshKeys = new WeakMap<object, number>();
      let nextKey = 0;
      const keyOf = (context: WebGL2RenderingContext): number => {
        const vao: unknown = context.getParameter(context.VERTEX_ARRAY_BINDING);
        if (!(vao instanceof WebGLVertexArrayObject)) return -1;
        const known = meshKeys.get(vao);
        if (known !== undefined) return known;
        nextKey++;
        meshKeys.set(vao, nextKey);
        return nextKey;
      };
      let drawnUnder = false;
      let shownSince: number | undefined;

      const record = (context: WebGL2RenderingContext, count: number): void => {
        draws++;
        if (context.isEnabled(context.DEPTH_TEST)) {
          if (labels.length > 0) drawnUnder = true;
          return;
        }
        labels.push(count);
        keys.push(keyOf(context));
      };
      const gl: DrawCalls = WebGL2RenderingContext.prototype;
      const drawArrays = gl.drawArrays;
      gl.drawArrays = function (mode, first, count) {
        record(this, count);
        drawArrays.call(this, mode, first, count);
      };
      const drawElements = gl.drawElements;
      gl.drawElements = function (mode, count, type, offset) {
        record(this, count);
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
        when === 'kill' ? kills > 0 : shownSince !== undefined && tick - shownSince >= when.damageAge;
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
          labels = [];
          keys = [];
          drawnUnder = false;
          callback(clock);
          // Other rAF users (the FPS readout) draw nothing; only the game's frames count.
          const hud = window.__game?.hud();
          if (draws === 0 || hud === undefined) return;
          // getContext hands back the game's existing context; read back in the same task as the render.
          const canvas = probe.hashing ? document.querySelector('#game canvas') : null;
          const context = canvas instanceof HTMLCanvasElement ? canvas.getContext('webgl2') : null;
          const hash = context === null ? undefined : hashPixels(context);
          probe.frames.push({ tick: hud.tick, paused: hud.paused, kills: hud.kills, gold: hud.gold, labels, keys, drawnUnder, hash });
          const showsDamage = labels.includes(damageIndices);
          shownSince = showsDamage ? (shownSince ?? hud.tick) : undefined;
          if (probe.pauseWhen === undefined || hud.paused || !shouldPause(probe.pauseWhen, hud.tick, hud.kills)) return;
          probe.pauseWhen = undefined;
          window.__game?.pause();
          probe.pausedAt = probe.frames.length;
        });
    },
    { damageIndices: DAMAGE_INDICES, frameMs: FRAME_MS },
  );
}

export const readProbe = (page: Page): Promise<Probe> =>
  page.evaluate(() => {
    if (window.__textProbe === undefined) throw new Error('no probe');
    return window.__textProbe;
  });

/** Restarts at `speed`, steps to tick `from` (default just before the first hit) and lets the game run, recording from there. */
export async function startGame(page: Page, speed: number, pauseWhen?: PauseWhen, from = FIRST_HIT_SOON): Promise<void> {
  await installProbe(page);
  await page.goto('/?debug=1&seed=1');
  await page.waitForFunction(() => window.__game !== undefined && (window.__textProbe?.frames.length ?? 0) > 0);
  await parkMouse(page);
  await page.evaluate(
    ({ s, from, when }) => {
      const game = window.__game;
      const probe = window.__textProbe;
      if (game === undefined || probe === undefined) throw new Error('no __game');
      game.restart();
      game.pause();
      game.setSpeed(s);
      game.step(from - game.hud().tick);
      probe.frames = [];
      probe.pauseWhen = when;
      game.resume();
    },
    { s: speed, from, when: pauseWhen },
  );
}

export const waitForPause = (page: Page, frames = 1): Promise<unknown> =>
  page.waitForFunction((count) => {
    const probe = window.__textProbe;
    return probe?.pausedAt !== undefined && probe.frames.length >= probe.pausedAt + count;
  }, frames);

/** Waits until `frames` frames have been drawn after the first kill. */
export const waitPastKill = (page: Page, frames: number): Promise<unknown> =>
  page.waitForFunction((after) => {
    const recorded = window.__textProbe?.frames ?? [];
    const kill = recorded.findIndex((frame) => frame.kills > 0);
    return kill >= 0 && recorded.length > kill + after;
  }, frames);

/** Waits for the next game frame drawn after now. */
export const nextFrame = (page: Page): Promise<unknown> =>
  page.evaluate(async () => {
    const count = window.__textProbe?.frames.length ?? 0;
    while ((window.__textProbe?.frames.length ?? 0) <= count) await new Promise((resolve) => requestAnimationFrame(resolve));
  });

export interface Span {
  readonly firstTick: number;
  readonly lastTick: number;
  readonly frames: number;
}

/** Runs of consecutive unpaused frames where `shows` holds; one still running when recording ended is left out. */
export function spans(frames: readonly TextFrame[], shows: (frame: TextFrame) => boolean): Span[] {
  const result: Span[] = [];
  let run: TextFrame[] = [];
  for (const frame of frames) {
    if (frame.paused) continue;
    if (shows(frame)) {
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

/**
 * Every label drawn with `count` indices, followed on its own by its mesh key: from the first unpaused frame that draws it
 * to the last before one that doesn't. Labels back to back are separate spans, in order of their first tick. One still on
 * screen when recording ended is left out.
 */
export function labelSpans(frames: readonly TextFrame[], count: number): Span[] {
  const result: Span[] = [];
  let open = new Map<number, Span>();
  for (const frame of frames) {
    if (frame.paused) continue;
    const next = new Map<number, Span>();
    for (const [index, drawn] of frame.labels.entries()) {
      const key = frame.keys[index];
      if (drawn !== count || key === undefined) continue;
      const run = open.get(key);
      const firstTick = run?.firstTick ?? frame.tick;
      next.set(key, { firstTick, lastTick: frame.tick, frames: (run?.frames ?? 0) + 1 });
    }
    for (const [key, run] of open) if (!next.has(key)) result.push(run);
    open = next;
  }
  return result.sort((a, b) => a.firstTick - b.firstTick);
}

/** On screen from the frame that runs its event to the last frame before it is `seconds` old, give or take a frame. */
export function expectLifetime(span: Span | undefined, seconds: number, ticksPerFrame: number): void {
  const lifetime = seconds * TICK_RATE;
  expect(span, 'a label came and went').toBeDefined();
  const ticks = (span?.lastTick ?? 0) - (span?.firstTick ?? 0);
  expect(ticks).toBeGreaterThanOrEqual(lifetime - 2 * ticksPerFrame);
  expect(ticks).toBeLessThanOrEqual(lifetime);
}

/** Restarts via the HUD button or the hook and returns the new game's frames before tick 60. */
export async function restartAndRecord(page: Page, via: 'button' | 'debug hook', screenshot: string): Promise<TextFrame[]> {
  const before = (await readProbe(page)).frames.length;
  if (via === 'button') await page.getByTestId('hud-restart').click();
  else await page.evaluate(() => window.__game?.restart());
  await page.waitForFunction(() => (window.__textProbe?.frames.at(-1)?.tick ?? Infinity) < 60);
  await page.screenshot({ path: screenshot });
  // The old game stays paused past tick 860 until the restart lands, so earlier ticks are the new game's.
  return (await readProbe(page)).frames.slice(before).filter((frame) => frame.tick < 60);
}

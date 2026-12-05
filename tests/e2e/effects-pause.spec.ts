import { expect, test, type Page } from '@playwright/test';
import type {} from '../../src/debug.ts';
import { parkMouse } from './mouse.ts';
import { lookHome } from './tiles.ts';
import { REVIEW_VIEWPORT } from './viewport.ts';

// Hit and death effects on screen are this spec's review evidence (#399).
test.use({ viewport: REVIEW_VIEWPORT });

/**
 * Regression test for #58 (fixed by #76): hit and death effects run on game time, so they freeze
 * on pause. Reads back every rendered frame's pixels, as in #58's reproduction.
 *
 * Real frames on purpose (#368): the kill has to happen in a frame, so its effects start on the frame of its own tick.
 * A hook step hands its events to the next frame late, after a jump in game time.
 */

/**
 * Vertex count of the death effect's dust puff (`IcosahedronGeometry(0.5, 0)`, non-indexed), which
 * nothing else in the scene draws. A frame with a draw of this size has a live death effect.
 */
const PUFF_VERTICES = 60;
const PAUSED_FRAMES = 30;

interface FrameRecord {
  readonly tick: number;
  readonly paused: boolean;
  readonly puffs: number;
  readonly hash: number | undefined;
}

interface Probe {
  frames: FrameRecord[];
  /** Pause right after the first frame whose kills exceed this. */
  pauseAfterKills: number | undefined;
  /** Index of the first frame rendered after the probe paused. */
  pausedAt: number | undefined;
}

/**
 * `drawArrays` typed as a function that takes the context as `this`: lib.dom declares it as a method, so saving it
 * unbound reads as a `this` bug, but the probe calls the saved one with `.call(this, …)`.
 */
interface DrawArrays {
  drawArrays: (this: WebGL2RenderingContext, ...args: Parameters<WebGL2RenderingContext['drawArrays']>) => void;
}

declare global {
  interface Window {
    __probe?: Probe;
  }
}

/**
 * Wraps rAF and WebGL draws so each game frame records its tick, its death-puff draws and a hash of
 * its pixels. Reads back in the same task as the render, so the drawing buffer is still intact.
 */
async function installProbe(page: Page): Promise<void> {
  await page.addInitScript(
    ({ puffVertices }) => {
      const probe: Probe = { frames: [], pauseAfterKills: undefined, pausedAt: undefined };
      window.__probe = probe;
      let draws = 0;
      let puffs = 0;
      const gl: DrawArrays = WebGL2RenderingContext.prototype;
      const drawArrays = gl.drawArrays;
      gl.drawArrays = function (mode, first, count) {
        draws++;
        if (count === puffVertices) puffs++;
        drawArrays.call(this, mode, first, count);
      };
      const hashPixels = (context: WebGL2RenderingContext): number => {
        const pixels = new Uint8Array(context.drawingBufferWidth * context.drawingBufferHeight * 4);
        context.readPixels(0, 0, context.drawingBufferWidth, context.drawingBufferHeight, context.RGBA, context.UNSIGNED_BYTE, pixels);
        let hash = 2166136261;
        for (const word of new Uint32Array(pixels.buffer)) hash = Math.imul(hash ^ word, 16777619);
        return hash >>> 0;
      };
      const raf = window.requestAnimationFrame.bind(window);
      window.requestAnimationFrame = (callback) =>
        raf((time) => {
          draws = 0;
          puffs = 0;
          callback(time);
          // Other rAF users (the FPS readout) draw nothing; only the game's frames count.
          const hud = window.__game?.hud();
          if (draws === 0 || hud === undefined) return;
          const watching = probe.pauseAfterKills !== undefined || probe.pausedAt !== undefined;
          // getContext hands back the game's existing context.
          const gl = watching ? document.querySelector('#game canvas') : null;
          const context = gl instanceof HTMLCanvasElement ? gl.getContext('webgl2') : null;
          const hash = context === null ? undefined : hashPixels(context);
          probe.frames.push({ tick: hud.tick, paused: hud.paused, puffs, hash });
          if (probe.pauseAfterKills === undefined || hud.kills <= probe.pauseAfterKills) return;
          probe.pauseAfterKills = undefined;
          window.__game?.pause();
          probe.pausedAt = probe.frames.length;
        });
    },
    { puffVertices: PUFF_VERTICES },
  );
}

const readProbe = (page: Page): Promise<Probe> =>
  page.evaluate(() => {
    if (window.__probe === undefined) throw new Error('no probe');
    return window.__probe;
  });

test('death effects freeze on pause at ×4 and carry on after resume (#58)', async ({ page }) => {
  await installProbe(page);
  await page.goto('/?debug=1&seed=1');
  await page.waitForFunction(() => window.__game !== undefined && (window.__probe?.frames.length ?? 0) > 0);
  await parkMouse(page);
  // Until parked, the mouse rests at (0, 0) and edge-scrolls the view, further the slower the frames; a restart keeps
  // the view, so the kill could land off screen and its puffs be culled (#424).
  await lookHome(page);

  // Find the first kill after tick 1100 with hook steps. Their events never reach the effects: the replay's restart
  // below drops them with the old driver.
  const killTick = await page.evaluate(() => {
    const game = window.__game;
    if (game === undefined) throw new Error('no __game');
    game.restart();
    game.pause();
    game.step(1100);
    const kills = game.hud().kills;
    while (game.hud().kills === kills) game.step(1);
    return game.hud().tick;
  });

  // Replay to 40 ticks (10 frames at ×4) before it, then let the driver run into the kill.
  await page.evaluate((target) => {
    const game = window.__game;
    const probe = window.__probe;
    if (game === undefined || probe === undefined) throw new Error('no __game');
    game.restart();
    game.pause();
    game.setSpeed(4);
    game.step(target - game.hud().tick);
    probe.frames = [];
    probe.pausedAt = undefined;
    probe.pauseAfterKills = game.hud().kills;
    game.resume();
  }, killTick - 40);

  await page.waitForFunction(
    (count) => {
      const probe = window.__probe;
      return probe?.pausedAt !== undefined && probe.frames.length >= probe.pausedAt + count;
    },
    PAUSED_FRAMES,
  );
  await page.screenshot({ path: 'test-results/effects-paused-after-kill.png' });
  const { frames, pausedAt } = await readProbe(page);
  if (pausedAt === undefined) throw new Error('probe never paused');

  expect(frames[pausedAt - 1]?.puffs, 'death effect on screen in the frame before the pause').toBeGreaterThan(0);
  const paused = frames.slice(pausedAt, pausedAt + PAUSED_FRAMES);
  expect(paused.every((frame) => frame.paused)).toBe(true);
  expect(paused.map((frame) => frame.puffs > 0), 'death effect stays on screen while paused').not.toContain(false);
  expect(paused[0]?.hash, 'canvas read back').toEqual(expect.any(Number));
  expect(new Set(paused.map((frame) => frame.hash)).size, 'paused frames are pixel-identical').toBe(1);

  await page.evaluate(() => {
    const probe = window.__probe;
    if (probe === undefined) throw new Error('no probe');
    probe.frames = [];
    probe.pausedAt = undefined;
    window.__game?.resume();
  });
  await page.waitForFunction(() => window.__probe?.frames.some((frame) => frame.puffs === 0) ?? false);
  const resumed = (await readProbe(page)).frames;
  const goneAt = resumed.find((frame) => frame.puffs === 0)?.tick ?? 0;
  // Live ~33 ticks of game time (DEATH_SECONDS): it neither expired during the pause nor restarts.
  expect(resumed[0]?.puffs, 'death effect still on screen on the first frame after resume').toBeGreaterThan(0);
  expect(goneAt - killTick).toBeGreaterThanOrEqual(25);
  expect(goneAt - killTick).toBeLessThanOrEqual(50);
});

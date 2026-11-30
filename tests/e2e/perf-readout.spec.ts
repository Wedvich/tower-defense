import { expect, test, type Page } from '@playwright/test';
import type {} from '../../src/debug.ts';

// FPS/UPS readout (#66) and game time (#78). CI renders WebGL in software, often well under 60 FPS, so every
// rate check allows for that, and each check reads its values in one page round trip.

/** Ticks the driver runs at most per frame (src/driver.ts), which caps UPS on a slow frame rate. */
const MAX_STEPS_PER_FRAME = 5;
const TICK_RATE = 60;

function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  return errors;
}

async function openGame(page: Page): Promise<void> {
  await page.goto('/?debug=1&seed=1');
  await expect(page.locator('#game canvas')).toBeVisible();
  await expect(page.getByTestId('perf')).toBeVisible();
}

interface RateSample {
  /** Shown on the readout at the end of the window. */
  readonly fps: number;
  readonly ups: number;
  /** Ticks per second over the window, measured through the debug hook. */
  readonly ticksPerSecond: number;
}

/** Waits `ms` in the page, then reads the readout and the tick rate the sim actually ran at over that time. */
const sampleRates = (page: Page, ms: number): Promise<RateSample> =>
  page.evaluate(async (windowMs) => {
    const game = window.__game;
    if (game === undefined) throw new Error('no __game');
    const read = (id: string): number => Number(document.querySelector(`[data-testid="${id}"]`)?.textContent);
    const startTick = game.hud().tick;
    const start = performance.now();
    await new Promise((resolve) => setTimeout(resolve, windowMs));
    const ticks = game.hud().tick - startTick;
    return { fps: read('perf-fps'), ups: read('perf-ups'), ticksPerSecond: (ticks * 1000) / (performance.now() - start) };
  }, ms);

/** Seconds shown by `hud-time` (`mm:ss`). */
const shownSeconds = (text: string | null): number => {
  const match = /^(\d{2,}):(\d{2})$/.exec(text ?? '');
  if (match?.[1] === undefined || match[2] === undefined) throw new Error(`hud-time shows "${text}"`);
  return Number(match[1]) * 60 + Number(match[2]);
};

interface TimeWindow {
  readonly before: string | null;
  readonly after: string | null;
  /** Sim tick when `after` was read. */
  readonly tick: number;
  readonly realSeconds: number;
  readonly fps: number;
}

/** Waits `ms` in the page; reads `hud-time` before and after, plus the tick and FPS at the end, in one round trip. */
const timeWindow = (page: Page, ms: number): Promise<TimeWindow> =>
  page.evaluate(async (windowMs) => {
    const game = window.__game;
    if (game === undefined) throw new Error('no __game');
    const read = (id: string): string | null => document.querySelector(`[data-testid="${id}"]`)?.textContent ?? null;
    const before = read('hud-time');
    const start = performance.now();
    await new Promise((resolve) => setTimeout(resolve, windowMs));
    // HUD updates in the same frame as the steps, so between frames its text matches the tick.
    return {
      before,
      after: read('hud-time'),
      tick: game.hud().tick,
      realSeconds: (performance.now() - start) / 1000,
      fps: Number(read('perf-fps')),
    };
  }, ms);

/** Restarts and pauses in one task, so no frame runs on the new game before the HUD shows it; returns the tick. */
const restartPaused = (page: Page, via: 'button' | 'hook'): Promise<number> =>
  page.evaluate((how) => {
    const game = window.__game;
    const button = document.querySelector('[data-testid="hud-restart"]');
    if (game === undefined || !(button instanceof HTMLButtonElement)) throw new Error('no __game or Restart button');
    if (how === 'button') button.click();
    else game.restart();
    game.pause();
    return game.hud().tick;
  }, via);

test('UPS reads about 60 at ×1 and 240 at ×4, drops to 0 on pause, and FPS is above 0', async ({ page }) => {
  const errors = collectErrors(page);
  await openGame(page);
  // Readout starts as "–" until its first refresh.
  await expect(page.getByTestId('perf-ups')).toHaveText(/^\d+$/);

  for (const speed of [1, 4]) {
    await page.evaluate((s) => window.__game?.setSpeed(s), speed);
    // Two refreshes span the meter's ~1 s window, so the readout no longer averages in the old speed.
    const { fps, ups, ticksPerSecond } = await sampleRates(page, 2_000);
    expect(fps, `FPS at ×${speed}`).toBeGreaterThan(0);
    // The sim keeps up at the target rate unless the frame rate caps it.
    const expected = Math.min(TICK_RATE * speed, MAX_STEPS_PER_FRAME * fps);
    expect(ups, `UPS at ×${speed} (${fps} FPS)`).toBeGreaterThanOrEqual(expected * 0.75);
    expect(ups, `UPS at ×${speed} (${fps} FPS)`).toBeLessThanOrEqual(TICK_RATE * speed * 1.1);
    // And the readout matches what the sim really ran.
    expect(Math.abs(ups - ticksPerSecond), `UPS ${ups} against ${ticksPerSecond} measured`).toBeLessThanOrEqual(
      ticksPerSecond * 0.25 + 2,
    );
  }

  await page.getByTestId('hud-pause').click();
  await expect(page.getByTestId('hud-pause')).toHaveText('Resume');
  // About a second for the window to drain, plus room for CI's slow frames.
  await expect(page.getByTestId('perf-ups')).toHaveText('0', { timeout: 3_000 });
  await expect(page.getByTestId('perf-fps')).not.toHaveText('0');
  expect(errors).toEqual([]);
});

test('Time is game time: about 4 s per real second at ×4, still while paused, 00:00 after Restart from the button and the debug hook', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await openGame(page);
  const time = page.getByTestId('hud-time');
  await expect(page.getByTestId('perf-fps')).toHaveText(/^\d+$/);

  await page.evaluate(() => window.__game?.setSpeed(4));
  // Let the meter's ~1 s window fill at ×4 before reading FPS.
  await timeWindow(page, 1_000);
  const fast = await timeWindow(page, 3_000);
  const advance = shownSeconds(fast.after) - shownSeconds(fast.before);
  const label = `at ×4: ${fast.before} → ${fast.after} in ${fast.realSeconds.toFixed(2)} s at ${fast.fps} FPS, tick ${fast.tick}`;
  expect(shownSeconds(fast.after), label).toBe(Math.floor(fast.tick / TICK_RATE));
  // 4 game seconds per real second unless slow frames cap the steps (#78 notes); ±1 for whole-second rounding.
  const gameSecondsPerSecond = Math.min(TICK_RATE * 4, MAX_STEPS_PER_FRAME * fast.fps) / TICK_RATE;
  expect(advance, label).toBeGreaterThanOrEqual(Math.floor(gameSecondsPerSecond * fast.realSeconds * 0.75) - 1);
  expect(advance, label).toBeLessThanOrEqual(Math.ceil(4 * fast.realSeconds) + 1);

  await page.getByTestId('hud-pause').click();
  await expect(page.getByTestId('hud-pause')).toHaveText('Resume');
  const paused = await timeWindow(page, 2_000);
  expect(paused.after, `paused: ${paused.before} → ${paused.after}`).toBe(paused.before);
  expect(shownSeconds(paused.after), `paused at tick ${paused.tick}`).toBe(Math.floor(paused.tick / TICK_RATE));
  expect(shownSeconds(paused.after), 'a reset must be visible').toBeGreaterThan(0);

  // Step applying Pause still runs its tick (#53).
  expect(await restartPaused(page, 'button')).toBe(1);
  await expect(time).toHaveText('00:00');

  // 600 ticks plus the pausing one: tick 602.
  await page.evaluate(() => window.__game?.step(600));
  await expect(time).toHaveText('00:10');
  expect(await restartPaused(page, 'hook')).toBe(1);
  await expect(time).toHaveText('00:00');
  expect(errors).toEqual([]);
});

interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

const WIDTHS = [1280, 1024, 1023, 768] as const;

test('the readout sits inside the viewport and clear of the HUD from 1280 down to 768 wide', async ({ page }) => {
  await page.setViewportSize({ width: WIDTHS[0], height: 720 });
  await openGame(page);
  await expect(page.getByTestId('perf-ups')).toHaveText(/^\d+$/);

  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 720 });
    const { perf, hud } = await page.evaluate(() => {
      const box = (element: Element | null): Box | null => {
        if (element === null) return null;
        const { x, y, width: w, height: h } = element.getBoundingClientRect();
        return { x, y, width: w, height: h };
      };
      return { perf: box(document.querySelector('.perf')), hud: box(document.querySelector('.hud')) };
    });
    if (perf === null || hud === null) throw new Error('readout or HUD missing');

    expect.soft(perf.x, `readout left at ${width}`).toBeGreaterThanOrEqual(0);
    expect.soft(perf.y, `readout top at ${width}`).toBeGreaterThanOrEqual(0);
    expect.soft(perf.x + perf.width, `readout right at ${width}`).toBeLessThanOrEqual(width);
    const overlaps =
      perf.x < hud.x + hud.width && hud.x < perf.x + perf.width && perf.y < hud.y + hud.height && hud.y < perf.y + perf.height;
    expect.soft(overlaps, `readout ${JSON.stringify(perf)} against HUD ${JSON.stringify(hud)} at ${width}`).toBe(false);
    await page.screenshot({ path: `test-results/perf-readout-${width}.png` });
  }
});

test('the readout and HUD buttons stay put as numbers change, on pause and on speed change', async ({ page }) => {
  await openGame(page);
  await expect(page.getByTestId('perf-ups')).toHaveText(/^\d+$/);

  const measure = (): Promise<Box[]> =>
    page.locator('.perf, .perf > *, .hud > *, .hud button').evaluateAll((elements) =>
      elements.map((element) => {
        const { x, y, width, height } = element.getBoundingClientRect();
        return { x, y, width, height };
      }),
    );
  const running = await measure();
  const upsAtX1 = await page.getByTestId('perf-ups').textContent();

  await page.getByRole('button', { name: 'Speed 4', exact: true }).click();
  await expect(page.getByTestId('perf-ups')).not.toHaveText(upsAtX1 ?? '', { timeout: 5_000 });
  expect(await measure()).toEqual(running);

  await page.getByTestId('hud-pause').click();
  await expect(page.getByTestId('perf-ups')).toHaveText('0', { timeout: 3_000 });
  expect(await measure()).toEqual(running);
});

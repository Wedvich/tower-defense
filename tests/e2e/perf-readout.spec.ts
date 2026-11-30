import { expect, test, type Page } from '@playwright/test';
import type {} from '../../src/debug.ts';

// FPS/UPS readout and round time (#66). CI renders WebGL in software, often well under 60 FPS, so every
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

/** Waits `ms` in the page and returns how far `hud-time` moved, in shown seconds. */
const timeAdvance = (page: Page, ms: number): Promise<{ before: string | null; after: string | null }> =>
  page.evaluate(async (windowMs) => {
    const read = (): string | null => document.querySelector('[data-testid="hud-time"]')?.textContent ?? null;
    const before = read();
    await new Promise((resolve) => setTimeout(resolve, windowMs));
    return { before, after: read() };
  }, ms);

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

test('Time counts real seconds at ×4 and while paused, and resets on Restart from the button and the debug hook', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await openGame(page);
  const time = page.getByTestId('hud-time');
  await expect(time).toHaveText(/^\d{2}:\d{2}$/);

  await page.evaluate(() => window.__game?.setSpeed(4));
  const fast = await timeAdvance(page, 3_000);
  // 3 s of wall clock: 2–4 shown seconds by rounding and frame timing; ×4 game time would show about 12.
  expect(shownSeconds(fast.after) - shownSeconds(fast.before), `at ×4: ${fast.before} → ${fast.after}`).toBeGreaterThanOrEqual(2);
  expect(shownSeconds(fast.after) - shownSeconds(fast.before), `at ×4: ${fast.before} → ${fast.after}`).toBeLessThanOrEqual(4);

  await page.getByTestId('hud-pause').click();
  await expect(page.getByTestId('hud-pause')).toHaveText('Resume');
  const paused = await timeAdvance(page, 2_000);
  expect(shownSeconds(paused.after) - shownSeconds(paused.before), `paused: ${paused.before} → ${paused.after}`).toBeGreaterThanOrEqual(1);
  expect(shownSeconds(paused.after)).toBeGreaterThanOrEqual(3);

  await page.getByTestId('hud-restart').click();
  await expect(time).toHaveText(/^00:0[01]$/);

  // Let the new round run past 00:01, so a reset is visible.
  await expect(time).toHaveText(/^00:0[2-9]$/, { timeout: 10_000 });
  await page.evaluate(() => window.__game?.restart());
  await expect(time).toHaveText(/^00:0[01]$/);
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

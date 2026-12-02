import { expect, test, type Page } from '@playwright/test';
import type {} from '../../src/debug.ts';
import { ENEMY_TYPES, STARTING_LIVES } from '../../src/sim/config.ts';
import { parkMouse, resizeViewport } from './mouse.ts';
import { REVIEW_VIEWPORT } from './viewport.ts';

// The path and enemies on screen are this spec's review evidence (#399).
test.use({ viewport: REVIEW_VIEWPORT });

/** Lives a leak can cost, cheapest and dearest enemy type (#182: a grunt 1, a brute 2). */
const LEAK_COSTS = Object.values(ENEMY_TYPES).map(({ livesPerLeak }) => livesPerLeak);

function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  return errors;
}

const hud = (page: Page) =>
  page.evaluate(() => {
    const game = window.__game;
    if (game === undefined) throw new Error('no __game');
    return game.hud();
  });

async function startPaused(page: Page): Promise<void> {
  await page.goto('/?debug=1&seed=1');
  await expect(page.locator('#game canvas')).toBeVisible();
  await parkMouse(page);
  await page.evaluate(() => window.__game?.pause());
}

// Ticks are relative to wherever the page was when paused, so screenshots show "about" this state.
// With seed 1 the tower (#7) holds every enemy until the first leak at about tick 1,490, the first brute (seed 1's
// 3rd spawn, #258).
// Lives per leaked enemy type are checked exactly in tests/sim; here lives only have to fall within their range.
test('enemies walk the U and leak at the west exit, raising leaks and lowering lives', async ({ page }) => {
  const errors = collectErrors(page);
  await startPaused(page);

  await page.evaluate(() => window.__game?.step(600));
  await page.screenshot({ path: 'test-results/path-and-enemies-600.png' });
  expect(await hud(page)).toMatchObject({ leaks: 0, lives: 20 });

  await page.evaluate(() => window.__game?.step(8_400));
  await page.screenshot({ path: 'test-results/path-and-enemies-9000.png' });
  const { leaks, lives } = await hud(page);
  expect(leaks).toBeGreaterThan(0);
  expect(lives).toBeLessThanOrEqual(STARTING_LIVES - Math.min(...LEAK_COSTS) * leaks);
  expect(lives).toBeGreaterThanOrEqual(STARTING_LIVES - Math.max(...LEAK_COSTS) * leaks);
  expect(errors).toEqual([]);
});

/** Ticks the game must advance by itself to count as running: 2 s at ×1, 0.5 s at ×4. */
const RUNNING_TICKS = 120;
/** Generous: proves the clock moves, not how fast. Under load UPS fell to ~50 at ×1 (#243). */
const RUNNING_TIMEOUT = 20_000;
/**
 * Two full wave cycles, spawns and break (#274), so the window always spans a whole wave whatever tick the real-time
 * run stopped on. Seed 1's tower kills at least 4 of each of waves 2–6: kills rise by well over 2.
 */
const KILL_TICKS = 2_400;

async function expectRunning(page: Page): Promise<void> {
  const from = (await hud(page)).tick;
  await expect
    .poll(async () => (await hud(page)).tick, { timeout: RUNNING_TIMEOUT })
    .toBeGreaterThan(from + RUNNING_TICKS);
}

// Real time on purpose (#368), but only to prove the loop keeps running at ×4 and after a resize; kills are counted over
// a fixed step count, so nothing depends on how many ticks the machine manages per second (#243).
test('keeps running at ×4 and after a resize, with kills still rising', async ({ page }) => {
  test.setTimeout(60_000);
  const errors = collectErrors(page);
  await startPaused(page);
  await page.evaluate(() => window.__game?.step(1_400));

  await page.evaluate(() => {
    window.__game?.setSpeed(4);
    window.__game?.resume();
  });
  await expectRunning(page);
  expect((await hud(page)).speed).toBe(4);

  await resizeViewport(page, { width: 600, height: 800 });
  await expectRunning(page);
  expect((await hud(page)).speed).toBe(4);

  await page.evaluate(() => window.__game?.pause());
  const before = (await hud(page)).kills;
  await page.evaluate((n) => window.__game?.step(n), KILL_TICKS);
  expect((await hud(page)).kills).toBeGreaterThan(before + 2);
  await page.screenshot({ path: 'test-results/path-and-enemies-resized.png' });
  expect(errors).toEqual([]);
});

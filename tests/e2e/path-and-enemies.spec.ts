import { expect, test, type Page } from '@playwright/test';
import type {} from '../../src/debug.ts';
import { ENEMY_TYPES, STARTING_LIVES } from '../../src/sim/config.ts';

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
  await page.evaluate(() => window.__game?.pause());
}

// Ticks are relative to wherever the page was when paused, so screenshots show "about" this state.
// With seed 1 the tower (#7) holds every enemy until the first leak at about tick 1,940, the first brute (#182).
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

// Kills rather than leaks: at ×4 the poll's 5 s is ~1,200 ticks, about 13 grunts, of which only ~19% leak.
test('keeps running at ×4 and after a resize, with kills still rising', async ({ page }) => {
  const errors = collectErrors(page);
  await startPaused(page);
  await page.evaluate(() => window.__game?.step(1_400));
  const before = (await hud(page)).kills;

  await page.evaluate(() => {
    window.__game?.setSpeed(4);
    window.__game?.resume();
  });
  await page.setViewportSize({ width: 600, height: 800 });
  await expect.poll(async () => (await hud(page)).kills).toBeGreaterThan(before + 2);
  expect((await hud(page)).speed).toBe(4);
  await page.evaluate(() => window.__game?.pause());
  await page.screenshot({ path: 'test-results/path-and-enemies-resized.png' });
  expect(errors).toEqual([]);
});

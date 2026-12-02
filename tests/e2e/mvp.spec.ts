import { expect, test, type Page } from '@playwright/test';
import type {} from '../../src/debug.ts';
import { ENEMY_TYPES, STARTING_LIVES } from '../../src/sim/config.ts';
import { parkMouse } from './mouse.ts';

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

/** Steps `ticks` paused from wherever the page is, so the HUD settles on one state; returns `hud()`. */
const stepPaused = (page: Page, ticks: number) =>
  page.evaluate((n) => {
    const game = window.__game;
    if (game === undefined) throw new Error('no __game');
    game.pause();
    game.step(n);
    return game.hud();
  }, ticks);

// Tick isn't on the HUD (#66); callers read it from the debug hook.
async function expectHudShows(page: Page, hud: { lives: number; kills: number; leaks: number }): Promise<void> {
  await expect(page.getByTestId('hud-lives')).toHaveText(String(hud.lives));
  await expect(page.getByTestId('hud-kills')).toHaveText(String(hud.kills));
  await expect(page.getByTestId('hud-leaks')).toHaveText(String(hud.leaks));
}

// With seed 1 the first leak comes at about tick 1,490 (the first brute, seed 1's 3rd spawn, #258), so 9,000 ticks
// has both kills and leaks.
// Lives per leaked enemy type are checked exactly in tests/sim; here the HUD only has to stay within their range.
test('MVP loop: the HUD tracks kills and leaks after 9,000 ticks, and Restart starts over', async ({ page }) => {
  const errors = collectErrors(page);
  await page.goto('/?debug=1&seed=1');
  await expect(page.locator('#game canvas')).toBeVisible();
  await parkMouse(page);
  for (const id of ['hud-time', 'hud-lives', 'hud-kills', 'hud-leaks']) await expect(page.getByTestId(id)).toBeVisible();

  const after = await stepPaused(page, 9_000);
  expect(after.tick).toBeGreaterThanOrEqual(9_000);
  expect(after.kills).toBeGreaterThan(0);
  expect(after.leaks).toBeGreaterThan(0);
  expect(after.lives).toBeLessThanOrEqual(STARTING_LIVES - Math.min(...LEAK_COSTS) * after.leaks);
  expect(after.lives).toBeGreaterThanOrEqual(STARTING_LIVES - Math.max(...LEAK_COSTS) * after.leaks);
  await expectHudShows(page, after);
  await page.screenshot({ path: 'test-results/mvp-9000.png' });

  // Click and pause in one task, so no frame runs on the new game before we read it.
  await expect(page.getByTestId('hud-restart')).toBeVisible();
  const restarted = await page.evaluate(() => {
    const game = window.__game;
    const button = document.querySelector('[data-testid="hud-restart"]');
    if (game === undefined || !(button instanceof HTMLButtonElement)) throw new Error('no __game or Restart button');
    button.click();
    game.pause();
    return game.hud();
  });
  // Step applying Pause still runs its tick (#53).
  expect(restarted).toMatchObject({ tick: 1, lives: 20, kills: 0, leaks: 0 });
  await expectHudShows(page, restarted);
  // Game time (#78): tick 1 is 00:00.
  await expect(page.getByTestId('hud-time')).toHaveText('00:00');
  await page.screenshot({ path: 'test-results/mvp-restarted.png' });
  expect(errors).toEqual([]);
});

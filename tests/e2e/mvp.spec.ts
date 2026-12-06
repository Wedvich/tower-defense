import { expect, test, type Page } from '@playwright/test';
import type {} from '../../src/debug.ts';
import type { Hud } from '../../src/sim/index.ts';
import { ENEMY_TYPES } from '../../src/sim/config.ts';
import { parkMouse } from './mouse.ts';
import { collectErrors } from './errors.ts';
import { meterText, sacrificed } from './volcano.ts';

/** Fill a leak can add to the volcano, cheapest and dearest enemy type (#182: a grunt 1, a brute 2). */
const LEAK_COSTS = Object.values(ENEMY_TYPES).map(({ meterFill }) => meterFill);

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
async function expectHudShows(page: Page, hud: Pick<Hud, 'volcano' | 'kills'>): Promise<void> {
  await expect(page.getByTestId('hud-volcano')).toHaveText(meterText(hud.volcano));
  await expect(page.getByTestId('hud-kills')).toHaveText(String(hud.kills));
  await expect(page.getByTestId('hud-eruptions')).toHaveText(String(hud.volcano.eruptions));
}

// With seed 1 the first leak comes at about tick 1,600 (wave 1's fourth enemy, a grunt, on the lanes to the crater
// behind the fog, #448 and #455) and the first eruption on tick 11,540 (#568), so 12,000 ticks has kills, leaks and an
// eruption.
// Fill per leaked enemy type is checked exactly in tests/sim; here the volcano only has to stay within its range.
test('MVP loop: the HUD tracks kills, the volcano and its eruptions after 12,000 ticks, and Restart starts over', async ({ page }) => {
  const errors = collectErrors(page);
  await page.goto('/?debug=1&seed=1');
  await expect(page.locator('#game canvas')).toBeVisible();
  await parkMouse(page);
  for (const id of ['hud-time', 'hud-volcano', 'hud-kills', 'hud-eruptions']) await expect(page.getByTestId(id)).toBeVisible();

  const after = await stepPaused(page, 12_000);
  expect(after.tick).toBeGreaterThanOrEqual(12_000);
  expect(after.kills).toBeGreaterThan(0);
  expect(after.leaks).toBeGreaterThan(0);
  expect(after.volcano.eruptions).toBeGreaterThan(0);
  expect(sacrificed(after.volcano)).toBeGreaterThanOrEqual(Math.min(...LEAK_COSTS) * after.leaks);
  expect(sacrificed(after.volcano)).toBeLessThanOrEqual(Math.max(...LEAK_COSTS) * after.leaks);
  await expectHudShows(page, after);
  await page.screenshot({ path: 'test-results/mvp-12000.png' });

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
  expect(restarted).toMatchObject({ tick: 1, kills: 0, leaks: 0, volcano: { fill: 0, threshold: 20, eruptions: 0 } });
  await expectHudShows(page, restarted);
  // Game time (#78): tick 1 is 00:00.
  await expect(page.getByTestId('hud-time')).toHaveText('00:00');
  await page.screenshot({ path: 'test-results/mvp-restarted.png' });
  expect(errors).toEqual([]);
});

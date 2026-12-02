import { expect, test, type Page } from '@playwright/test';
import type {} from '../../src/debug.ts';
import { ENEMY_TYPES } from '../../src/sim/config.ts';
import { parkMouse } from './mouse.ts';

/** The most lives one leak can cost (#182: a brute's 2). */
const MAX_LEAK_COST = Math.max(...Object.values(ENEMY_TYPES).map(({ livesPerLeak }) => livesPerLeak));

function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  return errors;
}

function collectSeeds(page: Page): number[] {
  const seeds: number[] = [];
  page.on('console', (message) => {
    const match = /^Seed (\d+) /.exec(message.text());
    if (match?.[1] !== undefined) seeds.push(Number(match[1]));
  });
  return seeds;
}

/** Steps `ticks` from wherever the world is, paused, and returns `serialize(world)`. */
const stepAndSerialize = (page: Page, ticks: number) =>
  page.evaluate((n) => {
    const game = window.__game;
    if (game === undefined) throw new Error('no __game');
    game.pause();
    game.step(n);
    return JSON.stringify(game.world);
  }, ticks);

/** Restarts and pauses in the same task, so no frame runs on the new world before we look at it. */
const restartPaused = (page: Page) =>
  page.evaluate(() => {
    const game = window.__game;
    if (game === undefined) throw new Error('no __game');
    game.restart();
    game.pause();
    return game.hud();
  });

test('restart with ?seed=1 starts over at tick 0 and replays the same game exactly', async ({ page }) => {
  const errors = collectErrors(page);
  const seeds = collectSeeds(page);
  await page.goto('/?debug=1&seed=1');
  await expect(page.locator('#game canvas')).toBeVisible();
  await parkMouse(page);

  // Not from tick 0: the page ran a few frames before we paused, so compare restarted games only.
  await restartPaused(page);
  const first = await stepAndSerialize(page, 1_500);
  await page.screenshot({ path: 'test-results/restart-before.png' });

  const hud = await restartPaused(page);
  // Step applying Pause still runs its tick (#53), so restarted game freezes at tick 1.
  expect(hud).toMatchObject({ tick: 1, leaks: 0, kills: 0, lives: 20 });
  await page.screenshot({ path: 'test-results/restart-tick1.png' });

  expect(await stepAndSerialize(page, 1_500)).toBe(first);
  expect(seeds).toEqual([1, 1, 1]);
  expect(errors).toEqual([]);
});

// Real time on purpose (#368): after a restart the loop must drive the new world, so its clock has to move by itself.
test('restart without ?seed logs a new seed and keeps the game running', async ({ page }) => {
  const errors = collectErrors(page);
  const seeds = collectSeeds(page);
  await page.goto('/?debug=1');
  await expect(page.locator('#game canvas')).toBeVisible();
  await parkMouse(page);
  await stepAndSerialize(page, 600);

  await restartPaused(page);
  expect(seeds).toHaveLength(2);
  expect(seeds[1]).not.toBe(seeds[0]);

  await page.evaluate(() => window.__game?.resume());
  await expect.poll(async () => page.evaluate(() => window.__game?.hud().tick ?? 0)).toBeGreaterThan(30);
  expect(errors).toEqual([]);
});

/** Steps paused, one tick at a time, until lives drop to `target` or below; returns the HUD. */
const stepUntilLives = (page: Page, target: number) =>
  page.evaluate((t) => {
    const game = window.__game;
    if (game === undefined) throw new Error('no __game');
    game.pause();
    for (let i = 0; i < 100_000 && game.hud().lives > t; i++) game.step(1);
    return game.hud();
  }, target);

test('the HUD marks lives at 0 and below, and its Restart button works by mouse and keyboard', async ({ page }) => {
  const errors = collectErrors(page);
  // Software WebGL is fill-bound and each of this test's ~40 round trips waits out a frame: at the default 1280×720
  // it ran close to its 30s timeout on CI (#347). Smallest supported HUD width at 16:9 has 36% of the pixels; HUD
  // layout is hud-pause-layout.spec.ts's job.
  await page.setViewportSize({ width: 768, height: 432 });
  await page.goto('/?debug=1&seed=1');
  await expect(page.locator('#game canvas')).toBeVisible();
  await parkMouse(page);

  const lives = page.getByTestId('hud-lives');
  const leaks = page.getByTestId('hud-leaks');
  const livesStat = page.locator('.hud-stat', { has: lives });
  const restart = page.getByTestId('hud-restart');
  await expect(lives).toHaveText('20');
  await expect(page.getByTestId('hud-kills')).toHaveText('0');
  await expect(leaks).toHaveText('0');
  await expect(livesStat).not.toHaveClass(/hud-stat-danger/);

  // A leak costs up to MAX_LEAK_COST lives (a brute's, #182), so lives can skip 1; stopping at MAX_LEAK_COST or below
  // still lands on a low but positive count.
  const low = await stepUntilLives(page, MAX_LEAK_COST);
  expect(low.lives).toBeGreaterThan(0);
  expect(low.lives).toBeLessThanOrEqual(MAX_LEAK_COST);
  await expect(lives).toHaveText(String(low.lives));
  await expect(livesStat).not.toHaveClass(/hud-stat-danger/);

  const zero = await stepUntilLives(page, 0);
  await expect(lives).toHaveText(String(zero.lives));
  await expect(leaks).toHaveText(String(zero.leaks));
  await expect(livesStat).toHaveClass(/hud-stat-danger/);

  const negative = await stepUntilLives(page, -3);
  expect(negative.lives).toBeLessThanOrEqual(-3);
  await expect(lives).toHaveText(String(negative.lives));
  await expect(livesStat).toHaveClass(/hud-stat-danger/);
  await page.screenshot({ path: 'test-results/hud-lives-negative.png' });

  await restart.click();
  await expect(lives).toHaveText('20');
  await expect(leaks).toHaveText('0');
  await expect(livesStat).not.toHaveClass(/hud-stat-danger/);

  await stepUntilLives(page, -1);
  await expect(livesStat).toHaveClass(/hud-stat-danger/);
  // Reach the button with Tab from the start of the page, not by focusing it directly.
  await page.evaluate(() => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  });
  // One plain evaluate per Tab: a locator evaluate resolves its selector first, which cost two frames per press on CI.
  const restartFocused = () =>
    page.evaluate(() => document.activeElement?.getAttribute('data-testid') === 'hud-restart');
  for (let i = 0; i < 20 && !(await restartFocused()); i++) {
    await page.keyboard.press('Tab');
  }
  await expect(restart).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(lives).toHaveText('20');
  await expect(livesStat).not.toHaveClass(/hud-stat-danger/);
  await page.screenshot({ path: 'test-results/hud-after-restart.png' });
  expect(errors).toEqual([]);
});

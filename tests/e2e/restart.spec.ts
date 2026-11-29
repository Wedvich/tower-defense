import { expect, test, type Page } from '@playwright/test';
import type {} from '../../src/debug.ts';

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

  // Not from tick 0: the page ran a few frames before we paused, so compare restarted games only.
  await restartPaused(page);
  const first = await stepAndSerialize(page, 1_500);
  await page.screenshot({ path: 'test-results/restart-before.png' });

  const hud = await restartPaused(page);
  expect(hud).toMatchObject({ tick: 0, leaks: 0, kills: 0, lives: 20 });
  await page.screenshot({ path: 'test-results/restart-tick0.png' });

  expect(await stepAndSerialize(page, 1_500)).toBe(first);
  expect(seeds).toEqual([1, 1, 1]);
  expect(errors).toEqual([]);
});

test('restart without ?seed logs a new seed and keeps the game running', async ({ page }) => {
  const errors = collectErrors(page);
  const seeds = collectSeeds(page);
  await page.goto('/?debug=1');
  await expect(page.locator('#game canvas')).toBeVisible();
  await stepAndSerialize(page, 600);

  await restartPaused(page);
  expect(seeds).toHaveLength(2);
  expect(seeds[1]).not.toBe(seeds[0]);

  await page.evaluate(() => window.__game?.resume());
  await expect.poll(async () => page.evaluate(() => window.__game?.hud().tick ?? 0)).toBeGreaterThan(30);
  expect(errors).toEqual([]);
});

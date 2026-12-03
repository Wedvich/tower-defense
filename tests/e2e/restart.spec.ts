import { expect, test, type Page } from '@playwright/test';
import type {} from '../../src/debug.ts';
import { ENEMY_TYPES } from '../../src/sim/config.ts';
import { parkMouse } from './mouse.ts';
import { collectErrors } from './errors.ts';
import { barPercent, meterText, stepUntilVolcano } from './volcano.ts';

/** The most fill one leak can add to the volcano (#182: a brute's 2). */
const MAX_LEAK_COST = Math.max(...Object.values(ENEMY_TYPES).map(({ meterFill }) => meterFill));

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
  expect(hud).toMatchObject({ tick: 1, leaks: 0, kills: 0, volcano: { fill: 0, threshold: 20, eruptions: 0 } });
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

test('the volcano meter resets on Restart, by mouse and keyboard', async ({ page }) => {
  const errors = collectErrors(page);
  // Software WebGL is fill-bound and each of this test's ~40 round trips waits out a frame: at the default 1280×720
  // it ran close to its 30s timeout on CI (#347). Smallest supported HUD width at 16:9 has 36% of the pixels; HUD
  // layout is hud-pause-layout.spec.ts's job.
  await page.setViewportSize({ width: 768, height: 432 });
  await page.goto('/?debug=1&seed=1');
  await expect(page.locator('#game canvas')).toBeVisible();
  await parkMouse(page);

  const meter = page.getByTestId('hud-volcano');
  const eruptions = page.getByTestId('hud-eruptions');
  const restart = page.getByTestId('hud-restart');
  await expect(meter).toHaveText('0 / 20');
  await expect(page.getByTestId('hud-kills')).toHaveText('0');
  await expect(eruptions).toHaveText('0');
  await expect.poll(() => barPercent(page)).toBe(0);

  // A leak adds up to MAX_LEAK_COST (a brute's, #182), so the meter can skip one; stopping MAX_LEAK_COST short of the
  // threshold or above still lands before the eruption.
  const near = await stepUntilVolcano(page, { eruptions: 0, fill: 20 - MAX_LEAK_COST });
  expect(near.volcano).toMatchObject({ threshold: 20, eruptions: 0 });
  expect(near.volcano.fill).toBeLessThan(20);
  await expect(meter).toHaveText(meterText(near.volcano));
  await expect.poll(() => barPercent(page)).toBeCloseTo((near.volcano.fill / 20) * 100, 1);

  // Past the first eruption, with fill on the meter again.
  const erupted = await stepUntilVolcano(page, { eruptions: 1, fill: 1 });
  expect(erupted.volcano).toMatchObject({ threshold: 25, eruptions: 1 });
  await expect(meter).toHaveText(meterText(erupted.volcano));
  await expect(eruptions).toHaveText('1');
  await page.screenshot({ path: 'test-results/hud-volcano-erupted.png' });

  await restart.click();
  await expect(meter).toHaveText('0 / 20');
  await expect(eruptions).toHaveText('0');
  await expect.poll(() => barPercent(page)).toBe(0);

  await stepUntilVolcano(page, { eruptions: 1, fill: 1 });
  await expect(eruptions).toHaveText('1');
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
  await expect(meter).toHaveText('0 / 20');
  await expect(eruptions).toHaveText('0');
  await expect.poll(() => barPercent(page)).toBe(0);
  await page.screenshot({ path: 'test-results/hud-after-restart.png' });
  expect(errors).toEqual([]);
});

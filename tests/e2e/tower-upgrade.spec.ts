import { expect, test, type Page } from '@playwright/test';
import type {} from '../../src/debug.ts';
import { field } from './startMap.ts';
import { parkMouse } from './mouse.ts';
import { clickTile, nextFrames } from './tiles.ts';
import { collectErrors } from './errors.ts';

// Tower upgrades through the tower panel, by mouse (#615, design #607 as revised and decided; panel #612), production
// build, seed 1. Game time advances only through `step`. The starting tower is tier 1; tier 2 costs 60 gold, and the
// game starts with 50.

/** The starting tower's tile centre. */
const STARTER = field({ x: 3.5, y: 12.5 });
const UPGRADE_COST = 60;

/** A fresh seed-1 game, paused with nothing under the pointer. */
async function openPaused(page: Page): Promise<void> {
  await page.goto('/?debug=1&seed=1');
  await expect(page.locator('#game canvas')).toBeVisible();
  await parkMouse(page);
  await page.evaluate(() => {
    const game = window.__game;
    if (game === undefined) throw new Error('no __game');
    game.restart();
    game.pause();
    game.step(120);
  });
  await nextFrames(page);
}

/** Steps the paused game, a second at a time, until the starter's kills have earned `gold`. */
async function earnGold(page: Page, gold: number): Promise<void> {
  const earned = await page.evaluate((target) => {
    const game = window.__game;
    if (game === undefined) throw new Error('no __game');
    for (let i = 0; i < 600 && game.hud().gold < target; i++) game.step(60);
    return game.hud().gold;
  }, gold);
  expect(earned).toBeGreaterThanOrEqual(gold);
  await nextFrames(page);
}

const selectedTier = (page: Page): Promise<string | null> =>
  page.evaluate(() => window.__game?.selection()?.stats?.tier ?? null);

test('with too little gold, the upgrade button is disabled and buys nothing', async ({ page }) => {
  const errors = collectErrors(page);
  await openPaused(page);
  await clickTile(page, STARTER);
  const button = page.getByTestId('tower-upgrade');
  await expect(page.getByTestId('tower-tier')).toHaveText('Tier 1');
  await expect(button).toHaveText(`Upgrade to tier 2 · ${UPGRADE_COST}`);
  expect(await page.evaluate(() => window.__game?.hud().gold)).toBeLessThan(UPGRADE_COST);

  await expect(button).toBeDisabled();
  await expect(page.getByTestId('tower-upgrade-cost')).toHaveAttribute('data-short', 'true');
  // A click on a disabled button doesn't reach the map or the sim.
  await button.click({ force: true });
  await nextFrames(page);
  expect(await selectedTier(page)).toBe('basic');
  await expect(page.getByTestId('tower-tier')).toHaveText('Tier 1');
  expect(errors).toEqual([]);
});

test('hovering the upgrade button previews tier 2’s stats, and buying it changes the tier tag and removes the button', async ({ page }) => {
  const errors = collectErrors(page);
  await openPaused(page);
  await earnGold(page, UPGRADE_COST);
  const gold = await page.evaluate(() => window.__game?.hud().gold ?? 0);
  await clickTile(page, STARTER);
  const button = page.getByTestId('tower-upgrade');
  await expect(page.getByTestId('tower-tier')).toHaveText('Tier 1');
  await expect(button).toBeEnabled();

  await test.step('without a hover, the stats read as they are', async () => {
    await expect(page.getByTestId('tower-damage')).toHaveText('5');
    await expect(page.getByTestId('tower-range')).toHaveText('4.5');
  });

  await test.step('hovering shows old → new for what changes, and nothing for the fire rate', async () => {
    await button.hover();
    await nextFrames(page);
    await expect(page.getByTestId('tower-damage')).toHaveText('5 → 10');
    await expect(page.getByTestId('tower-range')).toHaveText('4.5 → 5.5');
    await expect(page.getByTestId('tower-fire-rate')).toHaveText('1.2/s');
    await page.screenshot({ path: 'test-results/tower-upgrade-preview.png' });
  });

  await test.step('clicking buys it: 60 gold, the tag reads Tier 2, the button is gone and the stats are tier 2’s', async () => {
    await button.click();
    await expect.poll(() => selectedTier(page)).toBe('basic.2');
    await expect(page.getByTestId('tower-tier')).toHaveText('Tier 2');
    await expect(page.getByTestId('tower-starter')).toBeVisible();
    await expect(button).toHaveCount(0);
    await expect(page.getByTestId('tower-damage')).toHaveText('10');
    await expect(page.getByTestId('tower-range')).toHaveText('5.5');
    expect(await page.evaluate(() => window.__game?.hud().gold)).toBe(gold - UPGRADE_COST);
    await parkMouse(page);
    await nextFrames(page);
    await page.screenshot({ path: 'test-results/tower-upgrade-bought.png' });
  });
  expect(errors).toEqual([]);
});

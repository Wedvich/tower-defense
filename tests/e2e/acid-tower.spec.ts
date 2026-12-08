import { expect, test, type Page } from '@playwright/test';
import type {} from '../../src/debug.ts';
import { TOWER_LANDING_TICKS, TOWER_TIERS } from '../../src/sim/config.ts';
import { expectPlacing, pickBuild } from './buildMenu.ts';
import { field } from './startMap.ts';
import { parkMouse } from './mouse.ts';
import { clickTile, nextFrames } from './tiles.ts';
import { collectErrors } from './errors.ts';

// The acid tower and a corroded brute through the panels (#655, design #640 Revision 3; panels #650, build menu #649),
// production build, seed 1, paused: game time advances only through `step`. The acid tower costs the 50 gold the game
// starts with; its tier 2 costs 60 more, earned from kills.

/** Beside the west lane where it comes into the start region along row 13, before the starter at (3, 12). */
const ACID_SITE = field({ x: 1.5, y: 12.5 });
const UPGRADE_COST = TOWER_TIERS['acid.2'].cost;
const TARGETING_LINE = 'Targets uncorroded armour first';
const CORRODES = '4 s · 16/s';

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

/** Builds an acid tower on `ACID_SITE` through the Build menu and a click, steps until it has landed, and stops placing. */
async function buildAcid(page: Page): Promise<void> {
  await pickBuild(page, 'tower', 'acid');
  await clickTile(page, ACID_SITE);
  await expect.poll(() => page.evaluate(() => window.__game?.build().pending?.tile ?? null)).toEqual({ x: Math.floor(ACID_SITE.x), y: Math.floor(ACID_SITE.y) });
  expect(await page.evaluate(() => window.__game?.hud().gold)).toBe(0);
  // Landed first: Escape on a pending tower cancels it.
  await page.evaluate((ticks) => window.__game?.step(ticks), TOWER_LANDING_TICKS + 1);
  await nextFrames(page);
  expect(await page.evaluate(() => window.__game?.build().pending ?? null)).toBeNull();
  await page.keyboard.press('Escape');
  await expectPlacing(page, null);
  expect(await page.evaluate(() => window.__game?.hud().gold)).toBe(0);
}

/** Steps the paused game, a second at a time, until kills have earned `gold`. */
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

const selectedTier = (page: Page): Promise<string | null> => page.evaluate(() => window.__game?.selection()?.stats?.tier ?? null);

interface CorrodedBrute {
  readonly entity: number;
  readonly x: number;
  readonly y: number;
}

/**
 * Steps the paused game a tick at a time until a brute is corroded with armour left, read from the world's plain-data
 * snapshot so the test needs no sim imports in the page; null if none is within `limit` ticks.
 */
const stepToCorrodedBrute = (page: Page, limit: number): Promise<CorrodedBrute | null> =>
  page.evaluate((maxTicks) => {
    const game = window.__game;
    if (game === undefined) throw new Error('no __game');
    const rows = (components: unknown, name: string): Map<number, Record<string, unknown>> => {
      const map = new Map<number, Record<string, unknown>>();
      const list: unknown = typeof components === 'object' && components !== null ? Object.entries(components).find(([key]) => key === name)?.[1] : undefined;
      if (!Array.isArray(list)) return map;
      for (const row of list) {
        if (!Array.isArray(row)) continue;
        const [entity, data] = row;
        if (typeof entity === 'number' && typeof data === 'object' && data !== null) map.set(entity, Object.fromEntries(Object.entries(data)));
      }
      return map;
    };
    for (let i = 0; i < maxTicks; i++) {
      game.step(1);
      const { components } = game.world.toJSON();
      const { tick } = game.hud();
      const armours = rows(components, 'Armour');
      const statuses = rows(components, 'StatusEffects');
      const positions = rows(components, 'Position');
      for (const [entity, { type }] of rows(components, 'Enemy')) {
        const corroded = statuses.get(entity)?.corroded;
        const untilTick = typeof corroded === 'object' && corroded !== null ? Object.entries(corroded).find(([key]) => key === 'untilTick')?.[1] : undefined;
        if (type !== 'brute' || typeof untilTick !== 'number' || tick >= untilTick || Number(armours.get(entity)?.current) <= 0) continue;
        const position = positions.get(entity);
        return { entity, x: Number(position?.x), y: Number(position?.y) };
      }
    }
    return null;
  }, limit);

test('an acid tower built from the Build menu shows Vs armour, Corrodes and its targeting line, and upgrades to Max tier', async ({ page }) => {
  const errors = collectErrors(page);
  await openPaused(page);
  await buildAcid(page);

  await clickTile(page, ACID_SITE);
  await expect.poll(() => selectedTier(page)).toBe('acid');
  await expect(page.getByTestId('selection-panel-title')).toContainText('Acid');
  await expect(page.getByTestId('tower-tier')).toHaveText('Tier 1');
  await expect(page.getByTestId('tower-damage')).toHaveText('2');
  await expect(page.getByTestId('tower-vs-armour')).toHaveText('2');
  await expect(page.getByTestId('tower-on-hit-corroded')).toHaveText(CORRODES);
  await expect(page.getByTestId('tower-targeting-note')).toHaveText(TARGETING_LINE);
  await expect(page.getByTestId('tower-max-tier')).toBeHidden();

  await earnGold(page, UPGRADE_COST);
  const gold = await page.evaluate(() => window.__game?.hud().gold ?? 0);
  const button = page.getByTestId('tower-upgrade');
  await expect(button).toHaveText(`Upgrade to tier 2 · ${UPGRADE_COST}`);
  await expect(button).toBeEnabled();

  await test.step('hovering previews tier 2: more damage, more against armour, more range, the same corrosion', async () => {
    await button.hover();
    await nextFrames(page);
    await expect(page.getByTestId('tower-damage')).toHaveText('2 → 3');
    await expect(page.getByTestId('tower-vs-armour')).toHaveText('2 → 3');
    await expect(page.getByTestId('tower-range')).toHaveText('4.5 → 5.5');
    await expect(page.getByTestId('tower-on-hit-corroded')).toHaveText(CORRODES);
  });

  await test.step('clicking buys it: 60 gold, Tier 2, Max tier in place of the button, and the same targeting line', async () => {
    await button.click();
    await expect.poll(() => selectedTier(page)).toBe('acid.2');
    await expect(page.getByTestId('tower-tier')).toHaveText('Tier 2');
    await expect(button).toHaveCount(0);
    await expect(page.getByTestId('tower-max-tier')).toBeVisible();
    await expect(page.getByTestId('tower-max-tier')).toHaveText('Max tier');
    await expect(page.getByTestId('tower-vs-armour')).toHaveText('3');
    await expect(page.getByTestId('tower-range')).toHaveText('5.5');
    await expect(page.getByTestId('tower-on-hit-corroded')).toHaveText(CORRODES);
    await expect(page.getByTestId('tower-targeting-note')).toHaveText(TARGETING_LINE);
    expect(await page.evaluate(() => window.__game?.hud().gold)).toBe(gold - UPGRADE_COST);
    await parkMouse(page);
    await nextFrames(page);
    await page.screenshot({ path: 'test-results/acid-tower-max-tier.png' });
  });
  expect(errors).toEqual([]);
});

test('a brute the acid tower has corroded shows its Armour and Corroded rows, and drops the armour line once its armour is gone', async ({ page }) => {
  const errors = collectErrors(page);
  await openPaused(page);
  await buildAcid(page);

  // Wave 1's brute is seed 1's third spawn; the acid tower corrodes it as it comes past.
  const brute = await stepToCorrodedBrute(page, 120 * 60);
  if (brute === null) throw new Error('no brute was corroded with armour left');
  await clickTile(page, brute);
  await expect.poll(() => page.evaluate(() => window.__game?.selection()?.entity ?? null)).toBe(brute.entity);
  await nextFrames(page);

  const view = await page.evaluate(() => window.__game?.selection()?.enemy ?? null);
  if (view === null) throw new Error('the selection is no enemy');
  expect(view.type).toBe('brute');
  expect(view.armour).toBeGreaterThan(0);
  expect(view.corrodedSeconds).not.toBeNull();
  await expect(page.getByTestId('enemy-armour')).toHaveText(`${Math.ceil(view.armour)} / ${view.maxArmour}`);
  await expect(page.getByTestId('enemy-armour-note')).toBeVisible();
  await expect(page.getByTestId('enemy-corroded')).toHaveText(`${(view.corrodedSeconds ?? 0).toFixed(1)} s`);
  await expect(page.getByTestId('enemy-corroded-note')).toHaveText("Armour wears away and doesn't block.");
  await page.screenshot({ path: 'test-results/acid-tower-corroded-brute.png' });

  await test.step('once its armour is gone the row reads 0 and the line under it hides', async () => {
    const armour = await page.evaluate((limit) => {
      const game = window.__game;
      if (game === undefined) throw new Error('no __game');
      for (let i = 0; i < limit; i++) {
        const enemy = game.selection()?.enemy;
        if (enemy === undefined || enemy === null || enemy.armour <= 0) return enemy?.armour ?? null;
        game.step(1);
      }
      return null;
    }, 60 * 60);
    if (armour === null) throw new Error('the brute left or kept its armour');
    await nextFrames(page);
    await expect(page.getByTestId('enemy-armour')).toHaveText(`0 / ${view.maxArmour}`);
    await expect(page.getByTestId('enemy-armour-note')).toBeHidden();
  });
  expect(errors).toEqual([]);
});

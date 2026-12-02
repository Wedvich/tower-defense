import { expect, test, type Locator, type Page } from '@playwright/test';
import type {} from '../../src/debug.ts';
import { MINE_COST, MINE_INTERVAL_TICKS, MINE_YIELD, STARTING_GOLD, TOWER_COST } from '../../src/sim/config.ts';
import { expectPlacing, mineItem, pickBuild, towerItem } from './buildMenu.ts';
import { field, GOLD_DEPOSIT_TILE } from './startMap.ts';
import { CHEAP_VIEWPORT } from './viewport.ts';
import { parkMouse } from './mouse.ts';

// Acceptance criteria from #257, seed 1: building a gold mine through the Build menu's Gold mine item (#254), and its payouts.

// Clicks on tiles and the Build menu, not layout: hud-pause-layout.spec.ts and top-bar.spec.ts own that. See viewport.ts.
test.use({ viewport: CHEAP_VIEWPORT });

interface ClientPoint {
  readonly clientX: number;
  readonly clientY: number;
}

interface Tile {
  readonly x: number;
  readonly y: number;
}

/** Tile centres: the gold deposit, and a free grass tile inside the U (placement.spec.ts builds a tower there). */
const DEPOSIT: Tile = { x: GOLD_DEPOSIT_TILE.x + 0.5, y: GOLD_DEPOSIT_TILE.y + 0.5 };
const GRASS: Tile = field({ x: 9.5, y: 6.5 });

function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  return errors;
}

/** Two frames, so input has re-picked under the pointer and the renderer has drawn the result. */
const nextFrames = (page: Page): Promise<void> =>
  page.evaluate(
    () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
  );

const hud = (page: Page) =>
  page.evaluate(() => {
    const game = window.__game;
    if (game === undefined) throw new Error('no __game');
    const { gold, kills, tick } = game.hud();
    return { gold, kills, tick };
  });

/** A fresh seed-1 game, paused at a fixed tick with nothing under the pointer. */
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

async function hover(page: Page, tile: Tile): Promise<ClientPoint> {
  const point = await page.evaluate(([x, y]) => {
    const game = window.__game;
    if (game === undefined) throw new Error('no __game');
    return game.screenOf(x, y);
  }, [tile.x, tile.y] as const);
  await page.mouse.move(point.clientX, point.clientY);
  await nextFrames(page);
  return point;
}

async function click(page: Page, tile: Tile): Promise<void> {
  const point = await hover(page, tile);
  await page.mouse.click(point.clientX, point.clientY);
  await nextFrames(page);
}

const canvas = (page: Page): Locator => page.locator('#game canvas');
const goldShown = async (page: Page): Promise<number> => Number(await page.getByTestId('hud-gold').textContent());

/** The mine's cost as its menu item shows it: `Gold mine · 25`. */
async function mineCostShown(page: Page): Promise<number> {
  const text = (await mineItem(page).textContent()) ?? '';
  const match = /^Gold mine · (\d+)$/.exec(text);
  if (match?.[1] === undefined) throw new Error(`unexpected mine label "${text}"`);
  return Number(match[1]);
}

/**
 * Steps the paused game one tick at a time for `ticks` ticks and returns every tick on which gold rose with no kill
 * that tick, with the rise: what a mine pays, kept apart from bounties.
 */
const payoutsOver = (page: Page, ticks: number): Promise<{ tick: number; gold: number }[]> =>
  page.evaluate((n) => {
    const game = window.__game;
    if (game === undefined) throw new Error('no __game');
    const payouts: { tick: number; gold: number }[] = [];
    let before = game.hud();
    for (let i = 0; i < n; i++) {
      game.step(1);
      const after = game.hud();
      if (after.kills === before.kills && after.gold !== before.gold) payouts.push({ tick: after.tick, gold: after.gold - before.gold });
      before = after;
    }
    return payouts;
  }, ticks);

async function placeMine(page: Page): Promise<number> {
  await pickBuild(page, 'mine');
  await click(page, DEPOSIT);
  await expectPlacing(page, null);
  return (await hud(page)).tick;
}

test('Gold mine shows a valid ghost only over the deposit, and a blocked one on grass', async ({ page }) => {
  const errors = collectErrors(page);
  await openPaused(page);
  expect(await mineCostShown(page)).toBe(MINE_COST);
  await expect(mineItem(page)).toBeEnabled();
  await expectPlacing(page, null);

  await pickBuild(page, 'mine');
  // Both kinds stay enabled while one is held: to switch, or to restart placement.
  await expect(mineItem(page)).toBeEnabled();
  await expect(towerItem(page)).toBeEnabled();

  await hover(page, GRASS);
  await expect(canvas(page)).toHaveCSS('cursor', 'not-allowed');
  await page.screenshot({ path: 'test-results/gold-mine-ghost-blocked.png' });

  await hover(page, DEPOSIT);
  await expect(canvas(page)).toHaveCSS('cursor', 'crosshair');
  await page.screenshot({ path: 'test-results/gold-mine-ghost-valid.png' });

  // A click on grass builds nothing and stays in placement mode.
  await click(page, GRASS);
  expect((await hud(page)).gold).toBe(STARTING_GOLD);
  await expectPlacing(page, 'mine');
  expect(errors).toEqual([]);
});

test('a mine on the deposit costs its price, then pays its yield every interval', async ({ page }) => {
  const errors = collectErrors(page);
  await openPaused(page);
  const cost = await mineCostShown(page);
  const before = await hud(page);
  expect(await goldShown(page)).toBe(before.gold);

  const built = await placeMine(page);
  await expect(page.getByTestId('hud-gold')).toHaveText(String(before.gold - cost));
  expect((await hud(page)).gold).toBe(before.gold - cost);
  await parkMouse(page);
  await nextFrames(page);
  await page.screenshot({ path: 'test-results/gold-mine-built.png' });

  // Two intervals and a little: exactly two payouts, one interval apart, each `MINE_YIELD`.
  const payouts = await payoutsOver(page, 2 * MINE_INTERVAL_TICKS + 10);
  expect(payouts).toEqual([
    { tick: built + MINE_INTERVAL_TICKS, gold: MINE_YIELD },
    { tick: built + 2 * MINE_INTERVAL_TICKS, gold: MINE_YIELD },
  ]);
  await nextFrames(page);
  await expect(page.getByTestId('hud-gold')).toHaveText(String((await hud(page)).gold));
  expect(errors).toEqual([]);
});

test('without a mine the same ticks pay nothing but bounties', async ({ page }) => {
  await openPaused(page);
  expect(await payoutsOver(page, 2 * MINE_INTERVAL_TICKS + 10)).toEqual([]);
});

test('a tower cannot be placed on the deposit', async ({ page }) => {
  const errors = collectErrors(page);
  await openPaused(page);

  await pickBuild(page, 'tower');
  await hover(page, DEPOSIT);
  await expect(canvas(page)).toHaveCSS('cursor', 'not-allowed');
  await page.screenshot({ path: 'test-results/gold-mine-tower-on-deposit.png' });
  await click(page, DEPOSIT);
  expect(await page.evaluate(() => window.__game?.build().pending ?? null)).toBeNull();
  expect((await hud(page)).gold).toBe(STARTING_GOLD);
  await expectPlacing(page, 'tower');
  await page.keyboard.press('Escape');
  await expectPlacing(page, null);

  // With the mine built, gold is below a tower's cost, so a tower can't be chosen at all.
  await placeMine(page);
  expect((await hud(page)).gold).toBeLessThan(TOWER_COST);
  await expect(towerItem(page)).toBeDisabled();
  expect(errors).toEqual([]);
});

test('the mine control is disabled while gold is below its cost', async ({ page }) => {
  const errors = collectErrors(page);
  await openPaused(page);
  const cost = await mineCostShown(page);

  // A tower spends all the starting gold.
  await pickBuild(page, 'tower');
  await click(page, GRASS);
  const { gold } = await hud(page);
  expect(gold).toBeLessThan(cost);
  await expect(page.getByTestId('hud-gold')).toHaveText(String(gold));
  await expect(mineItem(page)).toBeDisabled();
  await expectPlacing(page, null);

  // Tick by tick until bounties reach the cost: the control enables on that tick.
  const reached = await page.evaluate(
    ([target, maxTicks]) => {
      const game = window.__game;
      if (game === undefined) throw new Error('no __game');
      for (let i = 0; i < maxTicks; i++) {
        const { gold: before } = game.hud();
        game.step(1);
        const { gold: after } = game.hud();
        if (after >= target) return { before, after };
      }
      throw new Error(`gold never reached ${target} in ${maxTicks} ticks`);
    },
    [cost, 60 * 60 * 10] as const,
  );
  expect(reached.before).toBeLessThan(cost);
  await nextFrames(page);
  await expect(page.getByTestId('hud-gold')).toHaveText(String(reached.after));
  await expect(mineItem(page)).toBeEnabled();
  expect(errors).toEqual([]);
});

test('Restart removes the mine and leaves the deposit', async ({ page }) => {
  // About ten menu clicks plus two restarts: up to 41 s on the CI runner at 1280×720, about 16 s at CHEAP_VIEWPORT (#352),
  // still too close to 30 s to drop the slow mark.
  test.slow();
  const errors = collectErrors(page);
  await openPaused(page);
  await placeMine(page);

  await page.getByTestId('hud-restart').click();
  await expect(page.getByTestId('hud-gold')).toHaveText(String(STARTING_GOLD));
  await page.evaluate(() => {
    const game = window.__game;
    if (game === undefined) throw new Error('no __game');
    game.pause();
    game.step(120);
  });
  await nextFrames(page);

  // No mine: no payouts over two intervals.
  expect(await payoutsOver(page, 2 * MINE_INTERVAL_TICKS + 10)).toEqual([]);

  // The deposit is still there: a mine is valid on it again, a tower is not.
  await pickBuild(page, 'mine');
  await hover(page, DEPOSIT);
  await expect(canvas(page)).toHaveCSS('cursor', 'crosshair');
  await page.screenshot({ path: 'test-results/gold-mine-after-restart.png' });
  // Switching kind mid-placement, through the menu.
  await pickBuild(page, 'tower');
  await hover(page, DEPOSIT);
  await expect(canvas(page)).toHaveCSS('cursor', 'not-allowed');
  await page.keyboard.press('Escape');
  await expectPlacing(page, null);

  const built = await placeMine(page);
  expect(await payoutsOver(page, MINE_INTERVAL_TICKS)).toEqual([{ tick: built + MINE_INTERVAL_TICKS, gold: MINE_YIELD }]);
  expect(errors).toEqual([]);
});

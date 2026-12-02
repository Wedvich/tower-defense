import { expect, test, type Locator, type Page } from '@playwright/test';
import type {} from '../../src/debug.ts';
import { MINE_COST, STARTING_GOLD } from '../../src/sim/config.ts';
import { createWorld, enqueueCommand, selectBuildSites, setupGame, step, type Point } from '../../src/sim/index.ts';
import { expectPlacing, mineItem, openBuildMenu, pickBuild, towerItem } from './buildMenu.ts';
import { field, GOLD_DEPOSIT_TILE } from './startMap.ts';
import { parkMouse } from './mouse.ts';
import { clickTile, nextFrames } from './tiles.ts';

// Acceptance criteria from #394, seed 1: mine-site markers (#391), the deposit panel's Build button (#393) and the coin
// in front of every cost (#392). Game time advances only through `step` (#368).

/** Tile centres: the gold deposit, and a free grass tile inside the U (gold-mine.spec.ts builds a tower there). */
const DEPOSIT: Point = { x: GOLD_DEPOSIT_TILE.x + 0.5, y: GOLD_DEPOSIT_TILE.y + 0.5 };
const GRASS: Point = field({ x: 9.5, y: 6.5 });

/**
 * What `selectBuildSites` says for a mine in a fresh game, and after a mine is built on the deposit. Placement reads
 * only the deposits, the mines and gold, none of which change before a build, so a world built here at tick 0 answers
 * for the page's paused game.
 */
const SITES = expectedSites();

function expectedSites(): { readonly fresh: Point[]; readonly afterMine: Point[] } {
  const world = createWorld({ seed: 1 });
  setupGame(world);
  const fresh = selectBuildSites(world, 'mine');
  enqueueCommand(world, { type: 'placeMine', x: GOLD_DEPOSIT_TILE.x, y: GOLD_DEPOSIT_TILE.y });
  step(world);
  return { fresh, afterMine: selectBuildSites(world, 'mine') };
}

function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  return errors;
}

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

async function click(page: Page, tile: Point): Promise<void> {
  await clickTile(page, tile);
  await nextFrames(page);
}

const siteMarkers = (page: Page): Promise<Point[]> =>
  page.evaluate(() => {
    const game = window.__game;
    if (game === undefined) throw new Error('no __game');
    return game.siteMarkers();
  });

const gold = (page: Page): Promise<number> =>
  page.evaluate(() => {
    const game = window.__game;
    if (game === undefined) throw new Error('no __game');
    return game.hud().gold;
  });

const selectedDeposit = (page: Page) =>
  page.evaluate(() => {
    const game = window.__game;
    if (game === undefined) throw new Error('no __game');
    return game.selection()?.deposit ?? null;
  });

const buildButton = (page: Page): Locator => page.getByTestId('deposit-build');
const panelTitle = (page: Page): Locator => page.getByTestId('selection-panel-title');

/** Clicks the free deposit and waits for its panel. */
async function selectDeposit(page: Page): Promise<void> {
  await click(page, DEPOSIT);
  await expect(panelTitle(page)).toHaveText('Gold Deposit');
}

test.describe('mine-site markers', () => {
  test('placing a mine marks exactly the free sites; a tower and Escape show none', async ({ page }) => {
    const errors = collectErrors(page);
    await openPaused(page);
    expect(SITES.fresh).toContainEqual(GOLD_DEPOSIT_TILE);
    expect(await siteMarkers(page)).toEqual([]);

    await pickBuild(page, 'mine');
    await expect.poll(() => siteMarkers(page)).toEqual(SITES.fresh);
    await parkMouse(page);
    await nextFrames(page);
    await page.screenshot({ path: 'test-results/mine-build-site-markers.png' });

    // Switching to a tower mid-placement takes the markers away.
    await pickBuild(page, 'tower');
    await expect.poll(() => siteMarkers(page)).toEqual([]);

    await pickBuild(page, 'mine');
    await expect.poll(() => siteMarkers(page)).toEqual(SITES.fresh);
    await page.keyboard.press('Escape');
    await expectPlacing(page, null);
    await expect.poll(() => siteMarkers(page)).toEqual([]);
    expect(errors).toEqual([]);
  });

  test('a mine built on a site removes the marker over it', async ({ page }) => {
    const errors = collectErrors(page);
    await openPaused(page);
    await pickBuild(page, 'mine');
    await expect.poll(() => siteMarkers(page)).toEqual(SITES.fresh);

    await click(page, DEPOSIT);
    await expectPlacing(page, null);
    expect(await gold(page)).toBe(STARTING_GOLD - MINE_COST);

    // Gold still covers another mine, so placement can start again; the built-on deposit is no longer a site.
    await pickBuild(page, 'mine');
    await nextFrames(page);
    await expect.poll(() => siteMarkers(page)).toEqual(SITES.afterMine);
    expect(await siteMarkers(page)).not.toContainEqual(GOLD_DEPOSIT_TILE);
    await page.keyboard.press('Escape');
    await expectPlacing(page, null);
    expect(errors).toEqual([]);
  });
});

test.describe('deposit panel Build button', () => {
  test('with enough gold it is enabled, and a click builds the mine and spends its cost', async ({ page }) => {
    const errors = collectErrors(page);
    await openPaused(page);
    await selectDeposit(page);

    const button = buildButton(page);
    await expect(button).toBeVisible();
    await expect(button).toBeEnabled();
    await expect(button).toHaveText(`Build gold mine · ${MINE_COST}`);
    await page.screenshot({ path: 'test-results/mine-build-button-enabled.png' });

    await button.click();
    await expect(page.getByTestId('hud-gold')).toHaveText(String(STARTING_GOLD - MINE_COST));
    expect(await gold(page)).toBe(STARTING_GOLD - MINE_COST);
    expect(await selectedDeposit(page)).toEqual({ resource: 'gold', mined: true });
    // A deposit with a mine has no button, and the click started no placement.
    await expect(button).toBeHidden();
    await expectPlacing(page, null);
    expect(await page.evaluate(() => window.__game?.build().pending ?? null)).toBeNull();

    // Selected again from the map, the tile is the mine's, still without the button.
    await page.keyboard.press('Escape');
    await click(page, DEPOSIT);
    await expect(panelTitle(page)).toHaveText('Gold Mine');
    await expect(button).toBeHidden();
    expect(errors).toEqual([]);
  });

  test('below the cost it is disabled, and it enables once gold reaches the cost', async ({ page }) => {
    const errors = collectErrors(page);
    await openPaused(page);
    // A tower spends all the starting gold.
    await pickBuild(page, 'tower');
    await click(page, GRASS);
    await expectPlacing(page, null);
    expect(await gold(page)).toBeLessThan(MINE_COST);

    await selectDeposit(page);
    const button = buildButton(page);
    await expect(button).toBeVisible();
    await expect(button).toBeDisabled();
    await page.screenshot({ path: 'test-results/mine-build-button-disabled.png' });

    // Tick by tick to one gold short of the cost (seed 1 gets there, with 1-gold bounties).
    const short = await stepUntilGold(page, MINE_COST - 1);
    expect(short).toBe(MINE_COST - 1);
    await nextFrames(page);
    await expect(page.getByTestId('hud-gold')).toHaveText(String(short));
    await expect(button).toBeDisabled();

    const reached = await stepUntilGold(page, MINE_COST);
    expect(reached).toBeGreaterThanOrEqual(MINE_COST);
    await expect(page.getByTestId('hud-gold')).toHaveText(String(reached));
    await expect(button).toBeEnabled();

    await button.click();
    await expect(page.getByTestId('hud-gold')).toHaveText(String(reached - MINE_COST));
    expect(await selectedDeposit(page)).toEqual({ resource: 'gold', mined: true });
    await expect(button).toBeHidden();
    expect(errors).toEqual([]);
  });
});

/** Steps the paused game one tick at a time until gold is at least `target`; returns the gold then. */
function stepUntilGold(page: Page, target: number): Promise<number> {
  return page.evaluate(
    ([goal, maxTicks]) => {
      const game = window.__game;
      if (game === undefined) throw new Error('no __game');
      for (let i = 0; i < maxTicks; i++) {
        const { gold } = game.hud();
        if (gold >= goal) return gold;
        game.step(1);
      }
      throw new Error(`gold never reached ${goal} in ${maxTicks} ticks`);
    },
    [target, 60 * 60 * 10] as const,
  );
}

test('the build menu items and the Build button show the coin in front of the amount', async ({ page }) => {
  const errors = collectErrors(page);
  await openPaused(page);

  await openBuildMenu(page);
  const tower = await coinedCost(towerItem(page));
  const mine = await coinedCost(mineItem(page));
  await page.screenshot({ path: 'test-results/mine-build-menu-costs.png' });
  await page.keyboard.press('Escape');

  await selectDeposit(page);
  await expect(buildButton(page)).toBeVisible();
  const button = await coinedCost(buildButton(page));

  expect({ tower, mine, button }).toEqual({ tower: '50', mine: String(MINE_COST), button: String(MINE_COST) });
  await page.screenshot({ path: 'test-results/mine-build-button-cost.png' });
  expect(errors).toEqual([]);
});

/**
 * Checks that `control`'s cost is a loaded gold coin image drawn left of the amount, and returns the amount's text.
 * Throws with what it found otherwise.
 */
async function coinedCost(control: Locator): Promise<string> {
  const icon = control.locator('.cost > img.resource-icon');
  await expect(icon).toHaveCount(1);
  await expect(icon).toBeVisible();
  await expect(icon).toHaveAttribute('alt', 'gold');
  await expect.poll(() => icon.evaluate((img) => img instanceof HTMLImageElement && img.complete && img.naturalWidth > 0)).toBe(true);

  return control.locator('.cost').evaluate((cost) => {
    const [first, ...rest] = [...cost.childNodes];
    if (!(first instanceof HTMLImageElement)) throw new Error('the coin is not the first child of the cost');
    const amount = rest.map((node) => node.textContent ?? '').join('');
    const textNode = rest.find((node) => node.nodeType === Node.TEXT_NODE && (node.textContent ?? '') !== '');
    if (textNode === undefined) throw new Error('the cost has no amount after the coin');
    const range = document.createRange();
    range.selectNodeContents(textNode);
    const text = range.getBoundingClientRect();
    const coin = first.getBoundingClientRect();
    if (coin.right > text.left + 0.5) throw new Error(`coin (right ${coin.right}) is not left of the amount (left ${text.left})`);
    const coinMid = (coin.top + coin.bottom) / 2;
    if (coinMid < text.top || coinMid > text.bottom) throw new Error('coin is not on the line of the amount');
    return amount;
  });
}

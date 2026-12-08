import { expect, test, type Locator, type Page } from '@playwright/test';
import type {} from '../../src/debug.ts';
import { STARTING_GOLD, TOWER_COST, TOWER_LANDING_TICKS, TOWER_TIERS } from '../../src/sim/config.ts';
import type { Point } from '../../src/sim/index.ts';
import { acidItem, expectPlacing, pickBuild, towerItem } from './buildMenu.ts';
import { field } from './startMap.ts';
import { parkMouse } from './mouse.ts';
import { clickTile, hoverTile, nextFrames } from './tiles.ts';
import { collectErrors } from './errors.ts';

// Acceptance criteria from #103 and #211, seed 1: building a tower through the Build menu (#254) and the canvas, paid in gold.

/** Tile centres: a free tile beside the west lane's last leg, and a tile on the west lane where it runs east along row 9. */
const FREE = field({ x: 7.5, y: 11.5 });
const PATH = field({ x: 4.5, y: 9.5 });
/** The tile under FREE. */
const FREE_TILE = field({ x: 7, y: 11 });
/** Tile centres on the crater (#448): its footprint's centre, under the volcano, and a corner of its ring. */
const CRATER = field({ x: 10.5, y: 10.5 });
const CRATER_RING = field({ x: 12.5, y: 8.5 });

const build = (page: Page) =>
  page.evaluate(() => {
    const game = window.__game;
    if (game === undefined) throw new Error('no __game');
    const { gold, pending } = game.build();
    return { gold, pending: pending === null ? null : pending.tile };
  });

/** Pauses, which runs one more tick if the game was running, and reads the build state in the same task. */
const pauseAndBuild = (page: Page) =>
  page.evaluate(() => {
    const game = window.__game;
    if (game === undefined) throw new Error('no __game');
    game.pause();
    const { gold, pending } = game.build();
    return { gold, pending: pending === null ? null : pending.tile };
  });

const selection = (page: Page) => page.evaluate(() => window.__game?.selection() ?? null);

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

/** Steps the paused game one tick past the drop (`TOWER_LANDING_TICKS`), then clicks the tower: only a landed tower is selectable. */
async function expectLandedAt(page: Page, tile: Point): Promise<void> {
  await page.evaluate((ticks) => window.__game?.step(ticks), TOWER_LANDING_TICKS + 1);
  await nextFrames(page);
  await clickTile(page, tile);
  await expect.poll(() => selection(page)).toMatchObject({ x: tile.x, y: tile.y });
  const after = await build(page);
  expect(after.pending).toBeNull();
  expect(after.gold).toBeLessThan(TOWER_COST);
}

const BUILD_LABEL = `Tower · ${TOWER_COST}`;

function canvas(page: Page): Locator {
  return page.locator('#game canvas');
}

test('Build enters placement mode; a path tile is blocked, a free tile builds a tower that lands', async ({ page }) => {
  const errors = collectErrors(page);
  await openPaused(page);
  const button = towerItem(page);
  await expect(button).toHaveText(BUILD_LABEL);
  await expectPlacing(page, null);

  await pickBuild(page, 'tower');
  // Item stays enabled while held: picking it again just restarts placement.
  await expect(button).toBeEnabled();

  await hoverTile(page, FREE);
  await expect(canvas(page)).toHaveCSS('cursor', 'crosshair');
  await nextFrames(page);
  await page.screenshot({ path: 'test-results/placement-ghost-valid.png' });

  await hoverTile(page, PATH);
  await expect(canvas(page)).toHaveCSS('cursor', 'not-allowed');
  await nextFrames(page);
  await page.screenshot({ path: 'test-results/placement-ghost-blocked.png' });

  await clickTile(page, PATH);
  await nextFrames(page);
  expect(await build(page)).toEqual({ gold: STARTING_GOLD, pending: null });
  await expectPlacing(page, 'tower');

  // Build while running: the tower spends the build, drops and lands. Pausing runs one more tick (#53), so the click's
  // command applies on a running tick even if no frame ran since; nothing waits on real time (#368).
  await page.evaluate(() => window.__game?.resume());
  await clickTile(page, FREE);
  const spent = await pauseAndBuild(page);
  // Kills may pay a bounty right after the spend, so gold is only known to be below the cost.
  expect(spent.gold).toBeLessThan(TOWER_COST);
  await expect(button).toHaveText(BUILD_LABEL);
  await expectPlacing(page, null);
  await expect(button).toBeDisabled();

  await expectLandedAt(page, FREE);
  await expect(button).toBeDisabled();
  expect(errors).toEqual([]);
});

test('the Acid tower item builds an acid tower, with the same ghost rules and pending flow as the basic tower (#649)', async ({ page }) => {
  const errors = collectErrors(page);
  await openPaused(page);
  const acidCost = TOWER_TIERS.acid.cost;

  await pickBuild(page, 'tower', 'acid');
  await hoverTile(page, PATH);
  await expect(canvas(page)).toHaveCSS('cursor', 'not-allowed');
  await clickTile(page, PATH);
  await nextFrames(page);
  expect(await build(page)).toEqual({ gold: STARTING_GOLD, pending: null });

  await hoverTile(page, FREE);
  await expect(canvas(page)).toHaveCSS('cursor', 'crosshair');
  await nextFrames(page);
  await page.screenshot({ path: 'test-results/placement-acid-ghost.png' });

  // Paused, so it waits as pending, and Escape gives the build back as for the basic tower.
  await clickTile(page, FREE);
  await expect.poll(() => build(page)).toEqual({ gold: STARTING_GOLD - acidCost, pending: FREE_TILE });
  await expectPlacing(page, null);
  await expect(acidItem(page)).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect.poll(() => build(page)).toEqual({ gold: STARTING_GOLD, pending: null });
  await expect(acidItem(page)).toBeEnabled();

  await pickBuild(page, 'tower', 'acid');
  await clickTile(page, FREE);
  await expect.poll(() => build(page)).toEqual({ gold: STARTING_GOLD - acidCost, pending: FREE_TILE });
  await expectLandedAt(page, FREE);
  expect((await selection(page))?.stats?.type).toBe('acid');
  expect(errors).toEqual([]);
});

test('the ghost shows the crater’s footprint and ring as not buildable, and a click there places nothing (#449)', async ({ page }) => {
  const errors = collectErrors(page);
  await openPaused(page);
  await pickBuild(page, 'tower');

  for (const [name, tile] of [['footprint', CRATER], ['ring', CRATER_RING]] as const) {
    await hoverTile(page, FREE);
    await expect(canvas(page)).toHaveCSS('cursor', 'crosshair');
    await hoverTile(page, tile);
    await expect(canvas(page), name).toHaveCSS('cursor', 'not-allowed');
    await nextFrames(page);
    await page.screenshot({ path: `test-results/placement-ghost-crater-${name}.png` });

    await clickTile(page, tile);
    await nextFrames(page);
    expect(await build(page), name).toEqual({ gold: STARTING_GOLD, pending: null });
    await expectPlacing(page, 'tower');
  }
  expect(errors).toEqual([]);
});

test('right-click leaves placement mode, and the next left-click places nothing', async ({ page }) => {
  const errors = collectErrors(page);
  await openPaused(page);
  const button = towerItem(page);

  await pickBuild(page, 'tower');
  await hoverTile(page, FREE);
  await expect(canvas(page)).toHaveCSS('cursor', 'crosshair');

  await clickTile(page, FREE, 'right');
  await expectPlacing(page, null);
  await expect(button).toBeEnabled();
  await expect(canvas(page)).not.toHaveCSS('cursor', 'crosshair');

  await clickTile(page, FREE);
  await nextFrames(page);
  expect(await build(page)).toEqual({ gold: STARTING_GOLD, pending: null });
  expect(errors).toEqual([]);
});

test('while paused, a placement waits as pending and Escape cancels it', async ({ page }) => {
  const errors = collectErrors(page);
  await openPaused(page);
  const button = towerItem(page);

  await pickBuild(page, 'tower');
  await clickTile(page, FREE);
  await expect.poll(() => build(page)).toEqual({ gold: STARTING_GOLD - TOWER_COST, pending: FREE_TILE });
  await expectPlacing(page, null);

  // Many frames later it is still pending: a paused game never starts the drop. Real frames on purpose: they are what
  // a paused game must ignore.
  await nextFrames(page, 20);
  expect(await build(page)).toEqual({ gold: STARTING_GOLD - TOWER_COST, pending: FREE_TILE });
  await parkMouse(page);
  await nextFrames(page);
  await page.screenshot({ path: 'test-results/placement-pending.png' });

  await page.keyboard.press('Escape');
  await expect.poll(() => build(page)).toEqual({ gold: STARTING_GOLD, pending: null });
  await expect(page.getByTestId('hud-gold')).toHaveText(String(STARTING_GOLD));
  await expect(button).toBeEnabled();
  expect(errors).toEqual([]);
});

test('a tower placed while paused lands after unpausing', async ({ page }) => {
  const errors = collectErrors(page);
  await openPaused(page);

  await pickBuild(page, 'tower');
  await clickTile(page, FREE);
  await expect.poll(() => build(page)).toEqual({ gold: STARTING_GOLD - TOWER_COST, pending: FREE_TILE });

  const pause = page.getByTestId('hud-pause');
  await pause.click();
  await expect(pause).toHaveText('Pause');
  // One running tick starts the drop, however few frames ran since the resume (#368).
  await page.evaluate(() => window.__game?.step(1));
  expect(await build(page)).toEqual({ gold: STARTING_GOLD - TOWER_COST, pending: null });
  // Escape after resuming cancels nothing.
  await page.keyboard.press('Escape');
  expect(await pauseAndBuild(page)).toEqual({ gold: STARTING_GOLD - TOWER_COST, pending: null });

  await expectLandedAt(page, FREE);
  expect(errors).toEqual([]);
});

test('Restart enables the Tower item again after the tower is spent', async ({ page }) => {
  const errors = collectErrors(page);
  await openPaused(page);
  const button = towerItem(page);

  await pickBuild(page, 'tower');
  await clickTile(page, FREE);
  await expect(page.getByTestId('hud-gold')).toHaveText(String(STARTING_GOLD - TOWER_COST));
  await expect(button).toBeDisabled();

  await page.getByTestId('hud-restart').click();
  await expect(page.getByTestId('hud-gold')).toHaveText(String(STARTING_GOLD));
  await expect(button).toHaveText(BUILD_LABEL);
  await expect(button).toBeEnabled();
  await expectPlacing(page, null);
  expect(await build(page)).toEqual({ gold: STARTING_GOLD, pending: null });
  expect(errors).toEqual([]);
});

test('gold starts at 50, the first tower spends it all, and the Tower item enables again once kills pay the cost', async ({ page }) => {
  const errors = collectErrors(page);
  await openPaused(page);
  const gold = page.getByTestId('hud-gold');
  const button = towerItem(page);
  await expect(gold).toHaveText(String(STARTING_GOLD));
  await expect(button).toHaveText(BUILD_LABEL);
  await expect(button).toBeEnabled();

  await pickBuild(page, 'tower');
  await clickTile(page, FREE);
  await expect(gold).toHaveText(String(STARTING_GOLD - TOWER_COST));
  await expect(button).toBeDisabled();
  await expectPlacing(page, null);

  // Paused, tick by tick, so the check below sees the first tick gold reaches the cost (seed 1).
  const reached = await page.evaluate(
    ([cost, maxTicks]) => {
      const game = window.__game;
      if (game === undefined) throw new Error('no __game');
      for (let i = 0; i < maxTicks; i++) {
        game.step(1);
        const { gold, tick } = game.hud();
        if (gold >= cost) return { gold, tick };
      }
      throw new Error(`gold never reached ${cost} in ${maxTicks} ticks`);
    },
    [TOWER_COST, 60 * 60 * 10] as const,
  );
  expect(reached.gold).toBeGreaterThanOrEqual(TOWER_COST);
  await expect(gold).toHaveText(String(reached.gold));
  await expect(button).toBeEnabled();
  await expect(button).toHaveText(BUILD_LABEL);
  await nextFrames(page);
  await parkMouse(page);
  await page.screenshot({ path: 'test-results/placement-gold-affordable.png' });
  expect(errors).toEqual([]);
});

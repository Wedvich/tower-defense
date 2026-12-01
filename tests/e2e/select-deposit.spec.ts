import { expect, test, type Locator, type Page } from '@playwright/test';
import type {} from '../../src/debug.ts';
import { DEPOSITS } from '../../src/sim/config.ts';
import { expectPlacing, pickBuild } from './buildMenu.ts';

// Acceptance criteria from #295 (panel: #294, picking: #293, Build menu: #254), production build, seed 1, paused.

interface ClientPoint {
  readonly clientX: number;
  readonly clientY: number;
}

interface Tile {
  readonly x: number;
  readonly y: number;
}

const [GOLD_DEPOSIT] = DEPOSITS.filter(({ resource }) => resource === 'gold');
if (GOLD_DEPOSIT === undefined) throw new Error('the map has no gold deposit');
const DEPOSIT: Tile = { x: GOLD_DEPOSIT.tile.x + 0.5, y: GOLD_DEPOSIT.tile.y + 0.5 };
/** Near a corner of the deposit's tile, off the mine's model: picking falls back to the tile there. */
const DEPOSIT_EDGE: Tile = { x: GOLD_DEPOSIT.tile.x + 0.1, y: GOLD_DEPOSIT.tile.y + 0.9 };
/** Seed 1's starting tower, and an empty grass tile (as in selection.spec.ts). */
const TOWER: Tile = { x: 6.5, y: 6.5 };
const GRASS: Tile = { x: 14.5, y: 11.5 };

function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  return errors;
}

/** Two frames, so input has re-picked under the pointer and the renderer and panel show the result. */
const nextFrames = (page: Page): Promise<void> =>
  page.evaluate(
    () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
  );

const screenOf = (page: Page, tile: Tile): Promise<ClientPoint> =>
  page.evaluate(([x, y]) => {
    const game = window.__game;
    if (game === undefined) throw new Error('no __game');
    return game.screenOf(x, y);
  }, [tile.x, tile.y] as const);

async function click(page: Page, tile: Tile): Promise<void> {
  const point = await screenOf(page, tile);
  await page.mouse.move(point.clientX, point.clientY);
  await nextFrames(page);
  await page.mouse.click(point.clientX, point.clientY);
  await nextFrames(page);
}

const selectedEntity = (page: Page): Promise<number | null> =>
  page.evaluate(() => {
    const game = window.__game;
    if (game === undefined) throw new Error('no __game');
    return game.selection()?.entity ?? null;
  });

const panel = (page: Page): Locator => page.getByTestId('selection-panel');
const title = (page: Page): Locator => page.getByTestId('selection-panel-title');
const hint = (page: Page): Locator => page.getByTestId('deposit-hint');
const mineYield = (page: Page): Locator => page.getByTestId('mine-yield');

/** A fresh seed-1 game, paused at a fixed tick with nothing under the pointer. */
async function openPaused(page: Page): Promise<void> {
  await page.goto('/?debug=1&seed=1');
  await expect(page.locator('#game canvas')).toBeVisible();
  await page.evaluate(() => {
    const game = window.__game;
    if (game === undefined) throw new Error('no __game');
    game.restart();
    game.pause();
    game.step(120);
  });
  await nextFrames(page);
}

async function placeMine(page: Page): Promise<void> {
  await pickBuild(page, 'mine');
  await click(page, DEPOSIT);
  await expectPlacing(page, null);
}

async function expectDeposit(page: Page, hintText: string): Promise<void> {
  await expect(panel(page)).toBeVisible();
  await expect(title(page)).toHaveText('Gold Deposit');
  await expect(hint(page)).toHaveText(hintText);
  await expect(mineYield(page)).toBeHidden();
}

async function expectMine(page: Page): Promise<void> {
  await expect(panel(page)).toBeVisible();
  await expect(title(page)).toHaveText('Gold Mine');
  await expect(mineYield(page)).toHaveText('+1 gold / 5 s');
  await expect(hint(page)).toBeHidden();
}

test('clicking the deposit shows Gold Deposit with the hint to build a mine', async ({ page }) => {
  const errors = collectErrors(page);
  await openPaused(page);
  await expect(panel(page)).toBeHidden();

  await click(page, DEPOSIT);
  await expectDeposit(page, 'Build a gold mine here');
  expect(await page.evaluate(() => window.__game?.selection()?.deposit ?? null)).toEqual({ resource: 'gold', mined: false });
  await page.mouse.move(0, 0);
  await nextFrames(page);
  await page.screenshot({ path: 'test-results/select-deposit-deposit.png' });
  expect(errors).toEqual([]);
});

test('a built mine shows Gold Mine with its yield, from its centre or its tile edge', async ({ page }) => {
  const errors = collectErrors(page);
  await openPaused(page);
  await placeMine(page);

  await click(page, DEPOSIT);
  await expectMine(page);
  const mine = await selectedEntity(page);
  expect(mine).not.toBeNull();
  await page.mouse.move(0, 0);
  await nextFrames(page);
  await page.screenshot({ path: 'test-results/select-deposit-mine.png' });

  // Deselect, so the edge click has to select on its own.
  await page.keyboard.press('Escape');
  await expect(panel(page)).toBeHidden();
  await click(page, DEPOSIT_EDGE);
  await expectMine(page);
  expect(await selectedEntity(page)).toBe(mine);
  expect(errors).toEqual([]);
});

test('picking Gold mine deselects the deposit, and once built its tile selects the mine', async ({ page }) => {
  const errors = collectErrors(page);
  await openPaused(page);
  await click(page, DEPOSIT);
  await expectDeposit(page, 'Build a gold mine here');

  // Entering placement deselects (#254), so the deposit's "mine stands here" hint isn't reachable from the UI.
  await pickBuild(page, 'mine');
  await expect(panel(page)).toBeHidden();
  expect(await selectedEntity(page)).toBeNull();

  await click(page, DEPOSIT);
  await expectPlacing(page, null);
  await expect(panel(page)).toBeHidden();

  await click(page, DEPOSIT);
  await expectMine(page);
  expect(errors).toEqual([]);
});

test('Escape and a click on empty grass deselect and hide the panel', async ({ page }) => {
  const errors = collectErrors(page);
  await openPaused(page);

  await click(page, DEPOSIT);
  await expect(panel(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(panel(page)).toBeHidden();
  expect(await selectedEntity(page)).toBeNull();

  await click(page, DEPOSIT);
  await expect(panel(page)).toBeVisible();
  await click(page, GRASS);
  await expect(panel(page)).toBeHidden();
  expect(await selectedEntity(page)).toBeNull();
  expect(errors).toEqual([]);
});

test('selecting a tower still shows the tower panel and its range ring', async ({ page }) => {
  const errors = collectErrors(page);
  await openPaused(page);

  // Small patches of ground 3 tiles from the tower, inside its 4.5-tile range, which the ring's fill tints.
  const patches = await Promise.all(
    [0, 1, 2, 3].map(async (i) => {
      const angle = (i * Math.PI) / 2 + Math.PI / 4;
      const { clientX, clientY } = await screenOf(page, { x: TOWER.x + 3 * Math.cos(angle), y: TOWER.y + 3 * Math.sin(angle) });
      return { x: Math.round(clientX) - 2, y: Math.round(clientY) - 2, width: 4, height: 4 };
    }),
  );
  const shoot = (): Promise<Buffer[]> => Promise.all(patches.map((clip) => page.screenshot({ clip })));
  const before = await shoot();

  await click(page, TOWER);
  await expect(panel(page)).toBeVisible();
  await expect(title(page)).toHaveText('Tower');
  await expect(page.getByTestId('tower-range')).toHaveText('4.5');
  await expect(hint(page)).toBeHidden();
  await expect(mineYield(page)).toBeHidden();

  // Paused, so only the selection changes what these patches show.
  await page.mouse.move(0, 0);
  await nextFrames(page);
  const after = await shoot();
  const tinted = after.filter((png, i) => !png.equals(before[i] ?? Buffer.alloc(0)));
  expect(tinted.length).toBeGreaterThanOrEqual(3);
  await page.screenshot({ path: 'test-results/select-deposit-tower.png' });
  expect(errors).toEqual([]);
});

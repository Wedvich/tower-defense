import { expect, test, type Locator, type Page } from '@playwright/test';
import type {} from '../../src/debug.ts';
import { TOWER_COST } from '../../src/sim/config.ts';
import type { Point } from '../../src/sim/index.ts';
import { UNLOCK_GOLD_PER_REGION } from '../../src/sim/utils/regions.ts';
import { expectPlacing, pickBuild } from './buildMenu.ts';
import { collectErrors } from './errors.ts';
import { cssColor, snapshot } from './minimapPixels.ts';
import { parkMouse } from './mouse.ts';
import { MAP } from './startMap.ts';
import { clickTile, hoverTile, nextFrames } from './tiles.ts';

// Region unlocking and the fog in the running game (#460: #455, #456, #457, #458), production build, seed 1, paused.
// The unlock goes through the region panel, so the driver applies it and delivers `regionUnlocked` to the fog: the
// hook's own steps never would (#531). Hover is tested through the real mouse, since a hidden enemy has no instance for
// the raycast to hit and `pickAt` skips the sim's `inFog` too (#457).

// `FIRST_MAP`'s 3×3 regions, row-major, with the start in the centre.
const WEST = 3;
const REGION_COUNT = MAP.regions.length;
/**
 * A grass tile in the west region, two tiles from the start region's edge and clear of the west lane, which crosses the
 * region along its rows 12 and 13 (world rows 32 and 33).
 */
const WEST_TILE: Point = { x: 18, y: 29 };
const WEST_CENTRE: Point = { x: WEST_TILE.x + 0.5, y: WEST_TILE.y + 0.5 };
/** Enough to unlock the west region and then build a tower in it. */
const GOLD_NEEDED = UNLOCK_GOLD_PER_REGION + TOWER_COST;
/** Seed 1 earns `GOLD_NEEDED` around tick 38,000; the cap only stops a balance change from looping for ever. */
const MAX_TICKS = 80_000;
/**
 * At tick 830 all six enemies of wave 1 walk the west lane on locked ground, west of the start region's edge at x = 20
 * (QA on PR #550). By `OUT_OF_FOG_TICK` the first has walked half a tile into the start region (enemy-hover.spec.ts).
 */
const IN_FOG_TICK = 830;
const OUT_OF_FOG_TICK = 880;
/**
 * How far a dot pixel's channels may be from `--minimap-enemy`: a dot at a fractional point leaves its pixels a hair off
 * the colour (1 a channel seen). The fog over terrain is over 150 off in red, so this still tells a dot from the fog.
 */
const DOT_CHANNEL_TOLERANCE = 8;

interface Enemy {
  readonly entity: number;
  readonly x: number;
  readonly y: number;
}

const minimapOf = (page: Page): Locator => page.getByRole('img', { name: 'Minimap' });
const cursor = (page: Page): Promise<string> => page.locator('#game canvas').evaluate((canvas) => canvas.style.cursor);
const gold = (page: Page): Promise<number> => page.evaluate(() => window.__game?.hud().gold ?? -1);
const selectedEntity = (page: Page): Promise<number | null> => page.evaluate(() => window.__game?.selection()?.entity ?? null);
const pending = (page: Page): Promise<Point | null> => page.evaluate(() => window.__game?.build().pending?.tile ?? null);

/** Every enemy in the world, by entity id, with where it stands. */
const enemies = (page: Page): Promise<Enemy[]> =>
  page.evaluate(() => {
    const game = window.__game;
    if (game === undefined) throw new Error('no __game');
    const { components } = game.world.toJSON();
    const table = new Map(typeof components === 'object' && components !== null ? Object.entries(components) : []);
    const rows = (name: string): Map<number, Record<string, unknown>> => {
      const list = table.get(name);
      const map = new Map<number, Record<string, unknown>>();
      if (!Array.isArray(list)) return map;
      for (const row of list) {
        if (!Array.isArray(row)) continue;
        const [entity, data] = row;
        if (typeof entity === 'number' && typeof data === 'object' && data !== null) map.set(entity, Object.fromEntries(Object.entries(data)));
      }
      return map;
    };
    const positions = rows('Position');
    return [...rows('Enemy').keys()]
      .sort((a, b) => a - b)
      .map((entity) => {
        const position = positions.get(entity);
        if (position === undefined) throw new Error(`enemy ${entity} has no position`);
        return { entity, x: Number(position.x), y: Number(position.y) };
      });
  });

/** Whether `point` lies in the west region, which starts locked. */
function inWest({ x, y }: Point): boolean {
  const region = MAP.regions[WEST];
  if (region === undefined) throw new Error('map has no west region');
  return x >= region.x && x < region.x + region.size && y >= region.y && y < region.y + region.size;
}

/** A new seed-1 game, paused, stepped to `tick` if given, with the mouse parked clear of the edges. */
async function openPaused(page: Page): Promise<void> {
  await page.goto('/?debug=1&seed=1');
  await expect(minimapOf(page)).toBeVisible();
  await parkMouse(page);
  await page.evaluate(() => {
    const game = window.__game;
    if (game === undefined) throw new Error('no __game');
    game.restart();
    game.pause();
  });
}

const stepTo = (page: Page, tick: number): Promise<void> =>
  page.evaluate((to) => {
    const game = window.__game;
    if (game === undefined) throw new Error('no __game');
    game.step(to - game.hud().tick);
  }, tick);

/** With placement held, whether the ghost on `point` shows it buildable, by the cursor. */
async function expectBuildable(page: Page, point: Point, buildable: boolean): Promise<void> {
  await hoverTile(page, point);
  await expect(page.locator('#game canvas')).toHaveCSS('cursor', buildable ? 'crosshair' : 'not-allowed');
}

test('unlocking the west region through its panel pays its cost, lifts its fog and makes its tiles buildable', async ({ page }) => {
  test.slow();
  const errors = collectErrors(page);
  await openPaused(page);
  const minimap = minimapOf(page);
  const panel = page.getByTestId('region-panel');
  const unlock = page.getByTestId('region-unlock');

  // Steps in chunks: what's left over past the target doesn't matter, only that both costs are covered.
  const reached = await page.evaluate(
    ({ target, cap }) => {
      const game = window.__game;
      if (game === undefined) throw new Error('no __game');
      while (game.hud().gold < target && game.hud().tick < cap) game.step(100);
      return game.hud().gold;
    },
    { target: GOLD_NEEDED, cap: MAX_TICKS },
  );
  expect(reached).toBeGreaterThanOrEqual(GOLD_NEEDED);
  await expect(minimap).toHaveAttribute('data-fog-regions', String(REGION_COUNT - 1));

  await test.step('locked, the tile is not buildable and a click there places nothing', async () => {
    await pickBuild(page, 'tower');
    await expectBuildable(page, WEST_CENTRE, false);
    await clickTile(page, WEST_CENTRE);
    await nextFrames(page);
    expect(await pending(page)).toBeNull();
    expect(await gold(page)).toBe(reached);
    await clickTile(page, WEST_CENTRE, 'right');
    await expectPlacing(page, null);
  });

  await test.step('a click on the fog opens the west region’s panel with its cost', async () => {
    await clickTile(page, WEST_CENTRE);
    await expect(panel).toBeVisible();
    await expect(panel).toHaveAttribute('data-region', String(WEST));
    await expect(panel).toHaveAttribute('data-state', 'unlockable');
    await expect(page.getByTestId('region-cost')).toHaveText(String(UNLOCK_GOLD_PER_REGION));
    await parkMouse(page);
    await nextFrames(page);
    await page.screenshot({ path: 'test-results/fog-unlock-panel.png' });
  });

  await test.step('Unlock pays exactly its cost, closes the panel and lifts the region’s fog on the minimap', async () => {
    await unlock.click();
    // Paused, the driver's step applies the command and nothing else: no kill can pay out in between.
    await expect.poll(() => gold(page)).toBe(reached - UNLOCK_GOLD_PER_REGION);
    await expect(page.getByTestId('hud-gold')).toHaveText(String(reached - UNLOCK_GOLD_PER_REGION));
    await expect(panel).toBeHidden();
    await expect(minimap).toHaveAttribute('data-fog-regions', String(REGION_COUNT - 2));
  });

  await test.step('unlocked, the same tile is buildable and a click places a tower there', async () => {
    await pickBuild(page, 'tower');
    await expectBuildable(page, WEST_CENTRE, true);
    await nextFrames(page);
    await page.screenshot({ path: 'test-results/fog-unlocked-ghost.png' });
    await clickTile(page, WEST_CENTRE);
    await expect.poll(() => pending(page)).toEqual(WEST_TILE);
    expect(await gold(page)).toBe(reached - UNLOCK_GOLD_PER_REGION - TOWER_COST);
  });

  await test.step('a click on the unlocked region opens no panel', async () => {
    await clickTile(page, { x: WEST_CENTRE.x - 2, y: WEST_CENTRE.y });
    await nextFrames(page);
    await expect(panel).toBeHidden();
  });

  expect(errors).toEqual([]);
});

test('an enemy in the fog can’t be hovered or selected, and its minimap dot is drawn over the fog', async ({ page }) => {
  test.slow();
  const errors = collectErrors(page);
  await openPaused(page);
  await stepTo(page, IN_FOG_TICK);
  const minimap = minimapOf(page);
  const enemyColor = await cssColor(minimap, '--minimap-enemy');
  const panel = page.getByTestId('region-panel');

  const fogged = await enemies(page);
  expect(fogged.length, 'wave 1 is on the map').toBeGreaterThan(0);
  for (const enemy of fogged) expect(inWest(enemy), `enemy ${enemy.entity} at (${enemy.x}, ${enemy.y}) is in the fog`).toBe(true);
  await expect(minimap).toHaveAttribute('data-fog-regions', String(REGION_COUNT - 1));

  for (const enemy of fogged) {
    await test.step(`enemy ${enemy.entity}: no hover, no selection, a dot on the minimap`, async () => {
      await hoverTile(page, enemy);
      expect(await cursor(page), 'the cursor shows a hover').toBe('');
      // The view is centred on the enemy, so the minimap's view outline is well clear of its dot.
      const { pixel } = await snapshot(minimap, enemy);
      const off = Math.max(...enemyColor.map((channel, i) => Math.abs((pixel[i] ?? -1) - channel)));
      expect(off, `the minimap shows the enemy’s dot: ${JSON.stringify(pixel)} for ${JSON.stringify(enemyColor)}`).toBeLessThanOrEqual(
        DOT_CHANNEL_TOLERANCE,
      );
      await page.mouse.down();
      await page.mouse.up();
      await expect(panel, 'the click lands on the fog, not the enemy').toHaveAttribute('data-region', String(WEST));
      expect(await selectedEntity(page)).toBeNull();
      await page.keyboard.press('Escape');
      await expect(panel).toBeHidden();
    });
  }
  await parkMouse(page);
  await nextFrames(page);
  await page.screenshot({ path: 'test-results/fog-enemies-hidden.png' });

  await test.step('out of the fog, the first enemy is hovered and selected where it stands', async () => {
    const [first] = fogged;
    if (first === undefined) throw new Error('no enemy');
    await stepTo(page, OUT_OF_FOG_TICK);
    const walked = (await enemies(page)).find(({ entity }) => entity === first.entity);
    if (walked === undefined) throw new Error(`enemy ${first.entity} is gone`);
    expect(inWest(walked), `enemy at (${walked.x}, ${walked.y}) has left the fog`).toBe(false);
    await hoverTile(page, walked);
    await expect.poll(() => cursor(page)).toBe('pointer');
    await page.mouse.down();
    await page.mouse.up();
    await expect.poll(() => selectedEntity(page)).toBe(first.entity);
  });

  expect(errors).toEqual([]);
});

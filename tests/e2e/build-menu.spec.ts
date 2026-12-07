import { expect, test, type Page } from '@playwright/test';
import type {} from '../../src/debug.ts';
import { MINE_COST, STARTING_GOLD, TOWER_COST, TOWER_TIERS } from '../../src/sim/config.ts';
import { acidItem, buildMenuItems, buildTrigger, expectPlacing, mineItem, openBuildMenu, pickBuild, towerItem } from './buildMenu.ts';
import { field } from './startMap.ts';
import { parkMouse } from './mouse.ts';
import { nextFrames, showTile } from './tiles.ts';
import { collectErrors } from './errors.ts';

// The Build menu (#254 as amended, checked by #257), seed 1: one `Build ▾` trigger with a dropdown of Tower, Acid tower
// (#649) and Gold mine.

const ACID_COST = TOWER_TIERS.acid.cost;
const ACID_NOTE = 'Corrodes armour. Other towers hit it in full.';

interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** A free grass tile beside the west lane's last leg (placement.spec.ts builds a tower there). */
const GRASS = field({ x: 7.5, y: 11.5 });

async function openPaused(page: Page): Promise<void> {
  await page.goto('/?debug=1&seed=1');
  await expect(page.locator('#game canvas')).toBeVisible();
  await parkMouse(page);
  await page.evaluate(() => document.fonts.ready);
  await page.evaluate(() => {
    const game = window.__game;
    if (game === undefined) throw new Error('no __game');
    game.restart();
    game.pause();
    game.step(120);
  });
  await nextFrames(page);
}

const buildState = (page: Page) =>
  page.evaluate(() => {
    const game = window.__game;
    if (game === undefined) throw new Error('no __game');
    const { gold, pending } = game.build();
    return { gold, pending: pending === null ? null : pending.tile };
  });

async function expectClosed(page: Page): Promise<void> {
  await expect(buildMenuItems(page)).toBeHidden();
  await expect(buildTrigger(page)).toHaveAttribute('aria-expanded', 'false');
}

test('the trigger is a menu button that opens and closes the dropdown', async ({ page }) => {
  const errors = collectErrors(page);
  await openPaused(page);
  const trigger = buildTrigger(page);
  await expect(trigger).toHaveText('Build ▾');
  await expect(trigger).toHaveAttribute('aria-haspopup', 'menu');
  await expect(trigger).toHaveAttribute('aria-controls', 'hud-build-menu-items');
  await expect(trigger).toBeEnabled();
  await expectClosed(page);

  await trigger.click();
  await expect(buildMenuItems(page)).toBeVisible();
  await expect(trigger).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByRole('menu', { name: 'Build' })).toBeVisible();
  // innerText, so the acid tower's second line reads as its own line.
  await expect(page.getByRole('menuitem')).toHaveText(
    [`Tower · ${TOWER_COST}`, `Acid tower · ${ACID_COST} ${ACID_NOTE}`, `Gold mine · ${MINE_COST}`],
    { useInnerText: true },
  );
  await expect(towerItem(page)).toBeFocused();

  // A second click on the trigger closes it again.
  await trigger.click();
  await expectClosed(page);
  expect(errors).toEqual([]);
});

test('Escape closes the menu and puts focus back on the trigger', async ({ page }) => {
  await openPaused(page);
  await openBuildMenu(page);
  await expect(towerItem(page)).toBeFocused();
  await page.keyboard.press('Escape');
  await expectClosed(page);
  await expect(buildTrigger(page)).toBeFocused();
  await expectPlacing(page, null);
});

test('with a ghost held, the first Escape closes only the menu and the second drops the ghost', async ({ page }) => {
  await openPaused(page);
  await pickBuild(page, 'tower');
  await openBuildMenu(page);

  await page.keyboard.press('Escape');
  await expectClosed(page);
  await expect(buildTrigger(page)).toBeFocused();
  await expectPlacing(page, 'tower');

  await page.keyboard.press('Escape');
  await expectPlacing(page, null);
});

test('a click outside the menu closes it: on the canvas, on the bar, and Restart', async ({ page }) => {
  const errors = collectErrors(page);
  await openPaused(page);

  await openBuildMenu(page);
  const grass = await showTile(page, GRASS);
  await page.mouse.click(grass.clientX, grass.clientY);
  await expectClosed(page);
  // Not placing, so the canvas click builds nothing.
  expect(await buildState(page)).toEqual({ gold: STARTING_GOLD, pending: null });

  await openBuildMenu(page);
  await page.getByTestId('hud-gold').click();
  await expectClosed(page);

  await openBuildMenu(page);
  await page.getByTestId('hud-restart').click();
  await expectClosed(page);

  // The debug hook's restart closes it too: the tick runs backwards.
  await openBuildMenu(page);
  await page.evaluate(() => window.__game?.restart());
  await expectClosed(page);
  expect(errors).toEqual([]);
});

test('picking an item closes the menu and starts placement of that kind; picking the other switches kind', async ({ page }) => {
  const errors = collectErrors(page);
  await openPaused(page);

  await pickBuild(page, 'tower');
  await expect(towerItem(page)).toHaveClass(/hud-build-item-placing/);
  await expect(mineItem(page)).not.toHaveClass(/hud-build-item-placing/);
  const grass = await showTile(page, GRASS);
  await page.mouse.move(grass.clientX, grass.clientY);
  await nextFrames(page);
  await expect(page.locator('#game canvas')).toHaveCSS('cursor', 'crosshair');

  // The acid tower is a tower too: the trigger holds 'tower', and only its item is marked.
  await pickBuild(page, 'tower', 'acid');
  await expect(acidItem(page)).toHaveClass(/hud-build-item-placing/);
  await expect(towerItem(page)).not.toHaveClass(/hud-build-item-placing/);
  await page.mouse.move(grass.clientX, grass.clientY);
  await nextFrames(page);
  await expect(page.locator('#game canvas')).toHaveCSS('cursor', 'crosshair');

  await pickBuild(page, 'mine');
  await expect(mineItem(page)).toHaveClass(/hud-build-item-placing/);
  await expect(towerItem(page)).not.toHaveClass(/hud-build-item-placing/);
  await expect(acidItem(page)).not.toHaveClass(/hud-build-item-placing/);
  // A mine is only valid on the deposit.
  await page.mouse.move(grass.clientX, grass.clientY);
  await nextFrames(page);
  await expect(page.locator('#game canvas')).toHaveCSS('cursor', 'not-allowed');

  // Picking the held kind again keeps placing it.
  await pickBuild(page, 'mine');
  expect(await buildState(page)).toEqual({ gold: STARTING_GOLD, pending: null });
  expect(errors).toEqual([]);
});

test('an item is disabled while gold is below its cost, and keyboard focus skips it', async ({ page }) => {
  await openPaused(page);
  await expect(towerItem(page)).toBeEnabled();
  await expect(acidItem(page)).toBeEnabled();
  await expect(mineItem(page)).toBeEnabled();

  // A tower spends all the starting gold: every item is out of reach, the trigger still opens.
  await pickBuild(page, 'tower');
  const grass = await showTile(page, GRASS);
  await page.mouse.click(grass.clientX, grass.clientY);
  await expect(page.getByTestId('hud-gold')).toHaveText(String(STARTING_GOLD - TOWER_COST));
  expect(STARTING_GOLD - TOWER_COST).toBeLessThan(MINE_COST);
  await expect(buildTrigger(page)).toBeEnabled();
  await openBuildMenu(page);
  await expect(towerItem(page)).toBeDisabled();
  await expect(acidItem(page)).toBeDisabled();
  await expect(mineItem(page)).toBeDisabled();
  await parkMouse(page);
  await page.screenshot({ path: 'test-results/build-menu-unaffordable.png' });
  await page.keyboard.press('Escape');
  await expectClosed(page);

  // Gold between the costs: only the mine is enabled, and opening by keyboard focuses it.
  await page.evaluate(
    ([target, maxTicks]) => {
      const game = window.__game;
      if (game === undefined) throw new Error('no __game');
      for (let i = 0; i < maxTicks && game.hud().gold < target; i++) game.step(1);
    },
    [MINE_COST, 60 * 60 * 10] as const,
  );
  const { gold } = await buildState(page);
  expect(gold).toBeGreaterThanOrEqual(MINE_COST);
  expect(gold).toBeLessThan(TOWER_COST);
  expect(gold).toBeLessThan(ACID_COST);
  await expect(mineItem(page)).toBeEnabled();
  await expect(towerItem(page)).toBeDisabled();
  await expect(acidItem(page)).toBeDisabled();
  await buildTrigger(page).focus();
  await page.keyboard.press('ArrowDown');
  await expect(mineItem(page)).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(mineItem(page)).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect(mineItem(page)).toBeFocused();
});

test('the keyboard opens the menu, arrows move and wrap, Enter picks, Tab leaves', async ({ page }) => {
  const errors = collectErrors(page);
  await openPaused(page);
  const trigger = buildTrigger(page);

  // Restart is the trigger's previous tab stop.
  await page.getByTestId('hud-restart').focus();
  await page.keyboard.press('Tab');
  await expect(trigger).toBeFocused();

  for (const key of ['Enter', 'Space', 'ArrowDown'] as const) {
    await trigger.focus();
    await page.keyboard.press(key);
    await expect(buildMenuItems(page), `${key} opens`).toBeVisible();
    await expect(trigger).toHaveAttribute('aria-expanded', 'true');
    await expect(towerItem(page), `${key} focuses the first item`).toBeFocused();
    await page.keyboard.press('Escape');
    await expectClosed(page);
  }

  await trigger.focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowDown');
  await expect(acidItem(page)).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(mineItem(page)).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(towerItem(page), 'ArrowDown wraps to the first item').toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect(mineItem(page), 'ArrowUp wraps to the last item').toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect(acidItem(page)).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect(towerItem(page)).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('Enter');
  await expectClosed(page);
  await expectPlacing(page, 'mine');
  await page.keyboard.press('Escape');
  await expectPlacing(page, null);

  expect(errors).toEqual([]);
});

test('Tab out of the open menu closes it', async ({ page }) => {
  await openPaused(page);
  await buildTrigger(page).focus();
  await page.keyboard.press('Enter');
  await expect(towerItem(page)).toBeFocused();
  await page.keyboard.press('Tab');
  await expectClosed(page);
});

test('Shift+Tab from an item closes the menu with focus on the trigger', async ({ page }) => {
  await openPaused(page);
  await buildTrigger(page).focus();
  await page.keyboard.press('Enter');
  await expect(towerItem(page)).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expectClosed(page);
  await expect(buildTrigger(page)).toBeFocused();
});

test('a click on the open menu never reaches the canvas under it', async ({ page }) => {
  const errors = collectErrors(page);
  // Default width, so the menu opens where it does at 1280 (layout follows width only), but a third of the height:
  // every round trip waits out a frame under software WebGL, and the menu needs only the top of the canvas (#352).
  await page.setViewportSize({ width: 1280, height: 360 });
  await openPaused(page);
  await pickBuild(page, 'tower');
  await openBuildMenu(page);

  // Canvas input only hears events the canvas is the target of, so every point of the menu must hit the menu.
  // The menu's and its last item's boxes come back from the same round trip.
  const { misses, menu, item } = await buildMenuItems(page).evaluate((menu) => {
    const { left, top, right, bottom } = menu.getBoundingClientRect();
    // Inset by the corner radius on every side: a rounded corner paints nothing, so a point there rightly hits what lies
    // under it. The last column and row are clamped, so each edge's samples sit the same distance inside it (#410).
    const style = getComputedStyle(menu);
    const radii = [style.borderTopLeftRadius, style.borderTopRightRadius, style.borderBottomLeftRadius, style.borderBottomRightRadius];
    const inset = Math.max(1, ...radii.map((radius) => Number.parseFloat(radius)));
    const samples = (from: number, to: number): number[] => {
      const out: number[] = [];
      for (let at = from; at < to; at += 4) out.push(at);
      return [...out, to];
    };
    const out: string[] = [];
    for (const x of samples(left + inset, right - inset))
      for (const y of samples(top + inset, bottom - inset)) {
        const hit = document.elementFromPoint(x, y);
        if (hit === null || !menu.contains(hit)) out.push(`(${x}, ${y}) → ${hit?.tagName ?? 'nothing'}`);
      }
    const box = (element: Element | null): Box | null => {
      if (element === null) return null;
      const { x, y, width, height } = element.getBoundingClientRect();
      return { x, y, width, height };
    };
    return { misses: out, menu: box(menu), item: box(menu.querySelector('[data-testid="hud-build-mine"]')) };
  });
  expect(misses, 'points of the open menu that hit something else').toEqual([]);
  if (menu === null || item === null) throw new Error('open menu has no box');
  // Bottom padding, below the last item.
  const pad = { x: item.x + item.width / 2, y: (item.y + item.height + menu.y + menu.height) / 2 };
  await page.mouse.click(pad.x, pad.y);
  await nextFrames(page);
  await expect(buildMenuItems(page), 'a click inside keeps it open').toBeVisible();
  // A right-click on the canvas cancels the ghost; on the menu it must not.
  await page.mouse.click(pad.x, pad.y, { button: 'right' });
  await nextFrames(page);
  await expectPlacing(page, 'tower');
  expect(await buildState(page)).toEqual({ gold: STARTING_GOLD, pending: null });

  await mineItem(page).click();
  await nextFrames(page);
  await expectClosed(page);
  expect(await buildState(page)).toEqual({ gold: STARTING_GOLD, pending: null });
  await expectPlacing(page, 'mine');
  expect(errors).toEqual([]);
});

interface Edges {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

interface MenuLayout {
  readonly menu: Edges;
  readonly trigger: Edges;
  readonly viewport: { readonly width: number; readonly height: number };
}

/** The open menu, its trigger and the viewport, in one round trip (#352). */
const menuLayout = (page: Page): Promise<MenuLayout> =>
  page.evaluate(() => {
    const edges = (selector: string): Edges => {
      const element = document.querySelector(selector);
      if (element === null) throw new Error(`${selector} missing`);
      const { left, top, right, bottom } = element.getBoundingClientRect();
      return { left, top, right, bottom };
    };
    const { clientWidth: width, clientHeight: height } = document.documentElement;
    return { menu: edges('#hud-build-menu-items'), trigger: edges('[data-testid="hud-build-menu"]'), viewport: { width, height } };
  });

/** Opens the menu, checks it lies fully inside the viewport, closes it again, and returns where it opened. */
async function openInside(page: Page, when: string): Promise<MenuLayout> {
  await openBuildMenu(page);
  const layout = await menuLayout(page);
  const { menu, viewport } = layout;
  const label = `${when}: menu ${JSON.stringify(menu)} in ${JSON.stringify(viewport)}`;
  expect.soft(menu.left, `${label}: left edge`).toBeGreaterThanOrEqual(0);
  expect.soft(menu.top, `${label}: top edge`).toBeGreaterThanOrEqual(0);
  expect.soft(menu.right, `${label}: right edge`).toBeLessThanOrEqual(viewport.width);
  expect.soft(menu.bottom, `${label}: bottom edge`).toBeLessThanOrEqual(viewport.height);
  await page.screenshot({ path: `test-results/build-menu-${viewport.width}-${when.replaceAll(' ', '-')}.png` });
  await page.keyboard.press('Escape');
  await expectClosed(page);
  return layout;
}

/**
 * Widens the stats HUD's right margin by just more than line one has to spare, so `Build ▾` wraps to the start of the
 * next line, as a wider HUD would push it (QA on PR #404); `false` takes the margin away again.
 */
const wrapBuild = (page: Page, wrap: boolean): Promise<void> =>
  page.evaluate((wrap) => {
    const bar = document.querySelector('[data-testid="top-bar"]');
    const hud = bar?.querySelector<HTMLElement>(':scope > .hud:not(.hud-builds)');
    const builds = bar?.querySelector(':scope > .hud-builds');
    if (bar === null || hud === null || hud === undefined || builds === null || builds === undefined) {
      throw new Error('top bar, stats HUD or Build group missing');
    }
    if (!wrap) {
      hud.style.marginRight = '';
      return;
    }
    const lineEnd = bar.getBoundingClientRect().right - Number.parseFloat(getComputedStyle(bar).paddingRight);
    hud.style.marginRight = `${lineEnd - builds.getBoundingClientRect().right + 1}px`;
  }, wrap);

test.describe('the Build menu at 768 wide', () => {
  // The narrowest supported width, where the top bar takes two lines. Width only: layout has no height queries.
  test.use({ viewport: { width: 768, height: 432 } });

  // Since the volcano meter widened the HUD (#443), Build starts line two at 768 as laid out: the case wrapBuild forces at 1024.
  test('the trigger starts a line below the HUD, at the left, and the open menu lies fully inside the viewport', async ({ page }) => {
    const errors = collectErrors(page);
    await openPaused(page);
    const { trigger, menu } = await openInside(page, 'as laid out');
    const hudBottom = await page
      .locator('[data-testid="top-bar"] > .hud:not(.hud-builds, .hud-waves)')
      .evaluate((hud) => hud.getBoundingClientRect().bottom);
    expect(trigger.top, 'the trigger on a line below the HUD').toBeGreaterThanOrEqual(hudBottom);
    expect(trigger.right - (menu.right - menu.left), 'right-aligned to the trigger, the menu would open off the left edge').toBeLessThan(0);
    expect(errors).toEqual([]);
  });
});

test.describe('the Build menu at 1024 wide, wrapped', () => {
  // The narrowest width where Build still starts on the HUD line (#443), so wrapBuild can move it to the next one and back.
  test.use({ viewport: { width: 1024, height: 720 } });

  test('the open menu lies fully inside the viewport, also with the trigger wrapped to the left, and reopens back under its trigger', async ({
    page,
  }) => {
    const errors = collectErrors(page);
    await openPaused(page);
    const first = await openInside(page, 'as laid out');

    await wrapBuild(page, true);
    const { trigger, menu } = await openInside(page, 'wrapped');
    expect(trigger.top, 'the trigger wrapped to a lower line').toBeGreaterThanOrEqual(first.trigger.bottom);
    expect(trigger.right - (menu.right - menu.left), 'right-aligned to the wrapped trigger, the menu would open off the left edge').toBeLessThan(0);

    // A shift left over from the wrapped layout would move the menu away from its trigger here.
    await wrapBuild(page, false);
    expect((await openInside(page, 'unwrapped again')).menu, 'reopened where it first opened').toEqual(first.menu);
    expect(errors).toEqual([]);
  });
});

const centreY = (box: Box): number => box.y + box.height / 2;
const rightOf = (box: Box): number => box.x + box.width;

for (const width of [1280, 1024] as const) {
  test.describe(`top bar with the Build menu at ${width} wide`, () => {
    test.use({ viewport: { width, height: 720 } });

    test('HUD, Build trigger and readout share one line; the open menu stays inside the window and leaves the bar alone', async ({
      page,
    }) => {
      const errors = collectErrors(page);
      await openPaused(page);
      await expect(page.getByTestId('perf-fps')).toHaveText(/^\d+$/);
      const measure = () =>
        page.evaluate(() => {
          const box = (selector: string): Box => {
            const element = document.querySelector(selector);
            if (element === null) throw new Error(`${selector} missing`);
            const { x, y, width: w, height: h } = element.getBoundingClientRect();
            return { x, y, width: w, height: h };
          };
          return {
            fixed: {
              bar: box('[data-testid="top-bar"]'),
              hud: box('.top-bar > .hud'),
              restart: box('[data-testid="hud-restart"]'),
              trigger: box('[data-testid="hud-build-menu"]'),
            },
            perf: box('[data-testid="perf"]'),
          };
        });

      const closed = await measure();
      const { fixed: closedBar, perf: closedPerf } = closed;
      // Readout's proportional digits shift its width by a fraction of a pixel when FPS ticks over, even paused (#304):
      // hold it only to its line and right edge.
      const expectBarUnchanged = async (when: string): Promise<void> => {
        const now = await measure();
        expect(now.fixed, `bar unchanged ${when}`).toEqual(closedBar);
        const label = `readout ${JSON.stringify(now.perf)} vs ${JSON.stringify(closedPerf)} ${when}`;
        expect(Math.abs(centreY(now.perf) - centreY(closedPerf)), `${label}: same line`).toBeLessThanOrEqual(1);
        expect(Math.abs(rightOf(now.perf) - rightOf(closedPerf)), `${label}: right edge`).toBeLessThanOrEqual(1);
      };

      const label = JSON.stringify(closed);
      expect(Math.abs(centreY(closedBar.trigger) - centreY(closedBar.hud)), `trigger on the HUD line: ${label}`).toBeLessThanOrEqual(1);
      expect(Math.abs(centreY(closedPerf) - centreY(closedBar.hud)), `readout on the HUD line: ${label}`).toBeLessThanOrEqual(1);
      expect(closedBar.trigger.x, 'trigger after Restart').toBeGreaterThan(closedBar.restart.x + closedBar.restart.width);
      expect(closedPerf.x, 'readout after the trigger').toBeGreaterThan(closedBar.trigger.x + closedBar.trigger.width);
      expect(rightOf(closedPerf), 'readout inside the window').toBeLessThanOrEqual(width);
      await parkMouse(page);
      await page.screenshot({ path: `test-results/build-menu-closed-${width}.png` });

      await openBuildMenu(page);
      await expectBarUnchanged('with the menu open');
      const menu = await buildMenuItems(page).boundingBox();
      if (menu === null) throw new Error('open menu has no box');
      expect(menu.y, 'menu below the trigger').toBeGreaterThanOrEqual(closedBar.trigger.y + closedBar.trigger.height);
      expect(menu.x).toBeGreaterThanOrEqual(0);
      expect(menu.x + menu.width).toBeLessThanOrEqual(width);
      await page.screenshot({ path: `test-results/build-menu-open-${width}.png` });

      await page.keyboard.press('Escape');
      await pickBuild(page, 'mine');
      await expectBarUnchanged('while placing');
      expect(errors).toEqual([]);
    });
  });
}

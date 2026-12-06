import { expect, test, type Page } from '@playwright/test';
import type {} from '../../src/debug.ts';
import { TOWER_LANDING_TICKS } from '../../src/sim/config.ts';
import { expectPlacing, pickBuild } from './buildMenu.ts';
import { field } from './startMap.ts';
import { parkMouse, resizeViewport } from './mouse.ts';
import { lookHome, screenOf } from './tiles.ts';
import { collectErrors } from './errors.ts';
import { meterText, stepUntilVolcano } from './volcano.ts';

// Full-width top bar (#228, checked by #229), production build, seed 1: HUD on the left, FPS/UPS readout at the right end.

interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

const TOLERANCE_PX = 0.5;
/** Below this width the readout takes its own line inside the bar (#228). */
const ONE_LINE_MIN_WIDTH = 1024;
/** From this width the wave readout fits the HUD line too; below it, down to ONE_LINE_MIN_WIDTH, it takes a line of its own (#276). */
const WAVES_ONE_LINE_MIN_WIDTH = 1280;
const WIDTHS = [1280, 1279, 1024, 1023, 768] as const;
/** How far past the bar's bottom edge the click test aims: clearly on the map, not on the bar's border. */
const CLICK_OFFSET_PX = 3;
/**
 * The top corner of what the default camera frames: the start core's north-west tile, grass. `CORNER_FAR` is that tile's
 * bottom corner, straight below on screen, and `CORNER_CENTRE` its centre.
 */
const CORNER = field({ x: 2, y: 2 });
const CORNER_FAR = field({ x: 3, y: 3 });
const CORNER_CENTRE = field({ x: 2.5, y: 2.5 });

/** Two frames, so input has re-picked under the pointer and the renderer has drawn the current world at the current size. */
const nextFrames = (page: Page): Promise<void> =>
  page.evaluate(
    () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
  );

/** A fresh seed-1 game, paused at a fixed tick, with the readout showing numbers. */
async function openPaused(page: Page): Promise<void> {
  await page.goto('/?debug=1&seed=1');
  await expect(page.locator('#game canvas')).toBeVisible();
  await parkMouse(page);
  // The start view on purpose: these check how the start framing sits under the bar, so nothing here moves the camera.
  await lookHome(page);
  await page.evaluate(() => document.fonts.ready);
  await expect(page.getByTestId('perf-fps')).toHaveText(/^\d+$/);
  await page.evaluate(() => {
    const game = window.__game;
    if (game === undefined) throw new Error('no __game');
    game.restart();
    game.pause();
    game.step(120);
  });
  await nextFrames(page);
}

interface LabelledBox {
  readonly label: string;
  readonly box: Box;
}

interface BarLayout {
  readonly bar: Box;
  readonly barPaddingRight: number;
  readonly hud: Box;
  readonly perf: Box;
  readonly waves: Box;
  /** Every stat and button in the HUD group. */
  readonly hudItems: readonly LabelledBox[];
  /** The bar and everything in it. */
  readonly all: readonly LabelledBox[];
  readonly scrollWidth: number;
  readonly clientWidth: number;
  readonly scrollX: number;
}

/**
 * One page round trip, so every box comes from the same frame. `readout` replaces both readout values first, in the same round trip, so
 * the meter's next refresh can't overwrite it before the measurement.
 */
const measureBar = (page: Page, readout?: string): Promise<BarLayout> =>
  page.evaluate((forced) => {
    const box = (element: Element): Box => {
      const { x, y, width, height } = element.getBoundingClientRect();
      return { x, y, width, height };
    };
    const labelled = (element: Element): LabelledBox => ({
      label:
        element.getAttribute('data-testid') ??
        element.getAttribute('aria-label') ??
        `${element.tagName.toLowerCase()}.${element.className} "${element.textContent?.trim() ?? ''}"`,
      box: box(element),
    });
    const one = (selector: string): Element => {
      const element = document.querySelector(selector);
      if (element === null) throw new Error(`${selector} missing`);
      return element;
    };
    if (forced !== undefined) {
      for (const id of ['perf-fps', 'perf-ups']) one(`[data-testid="${id}"]`).textContent = forced;
    }
    const bar = one('[data-testid="top-bar"]');
    return {
      bar: box(bar),
      barPaddingRight: Number.parseFloat(getComputedStyle(bar).paddingRight),
      hud: box(one('.top-bar > .hud')),
      perf: box(one('.top-bar > [data-testid="perf"]')),
      waves: box(one('.top-bar > [data-testid="hud-waves"]')),
      hudItems: [...document.querySelectorAll('.hud > *, .hud button')].map(labelled),
      all: [bar, ...bar.querySelectorAll('*')].filter((element) => element.getClientRects().length > 0).map(labelled),
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
      scrollX: window.scrollX,
    };
  }, readout);

const overlaps = (a: Box, b: Box): boolean =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

/** Bar centres its items vertically, so items on one line share a centre. */
const sameLine = (a: Box, b: Box): boolean => Math.abs(a.y + a.height / 2 - (b.y + b.height / 2)) <= 1;

for (const width of WIDTHS) {
  test.describe(`top bar at ${width} wide`, () => {
    test.use({ viewport: { width, height: 720 } });

    test('spans the window edge to edge, nothing in it leaves the window, and the page does not scroll sideways', async ({
      page,
    }) => {
      const errors = collectErrors(page);
      await openPaused(page);
      const layout = await measureBar(page);

      expect.soft(Math.abs(layout.bar.x), 'bar left edge').toBeLessThanOrEqual(TOLERANCE_PX);
      expect.soft(Math.abs(layout.bar.y), 'bar top edge').toBeLessThanOrEqual(TOLERANCE_PX);
      expect.soft(Math.abs(layout.bar.x + layout.bar.width - width), 'bar right edge').toBeLessThanOrEqual(TOLERANCE_PX);
      expect(layout.all.length, 'bar and its contents').toBeGreaterThan(1);
      for (const { label, box } of layout.all) {
        expect.soft(box.x, `${label} left edge`).toBeGreaterThanOrEqual(0);
        expect.soft(box.y, `${label} top edge`).toBeGreaterThanOrEqual(0);
        expect.soft(box.x + box.width, `${label} right edge`).toBeLessThanOrEqual(width);
        expect.soft(box.y + box.height, `${label} bottom edge inside the bar`).toBeLessThanOrEqual(
          layout.bar.y + layout.bar.height + TOLERANCE_PX,
        );
      }
      expect.soft(layout.scrollWidth, 'document scroll width').toBe(layout.clientWidth);
      expect.soft(layout.scrollX, 'window.scrollX').toBe(0);
      await page.screenshot({ path: `test-results/top-bar-${width}.png` });
      expect(errors).toEqual([]);
    });

    test(`puts the readout at the bar's right end, ${width >= ONE_LINE_MIN_WIDTH ? 'on the HUD line' : 'on its own line'}, clear of every HUD stat and button`, async ({
      page,
    }) => {
      await openPaused(page);
      const { bar, barPaddingRight, hud, perf, hudItems } = await measureBar(page);
      const label = `readout ${JSON.stringify(perf)} in bar ${JSON.stringify(bar)}`;

      expect(Math.abs(perf.x + perf.width - (bar.x + bar.width - barPaddingRight)), `${label}: right edge`).toBeLessThanOrEqual(
        TOLERANCE_PX,
      );
      if (width >= ONE_LINE_MIN_WIDTH) {
        expect(sameLine(perf, hud), `${label}: same line as HUD ${JSON.stringify(hud)}`).toBe(true);
      } else {
        expect(perf.y, `${label}: below HUD ${JSON.stringify(hud)}`).toBeGreaterThanOrEqual(hud.y + hud.height);
      }
      expect(hudItems.length).toBeGreaterThan(0);
      for (const item of hudItems) {
        expect.soft(overlaps(perf, item.box), `${label} against ${item.label} ${JSON.stringify(item.box)}`).toBe(false);
      }
    });

    test(`puts the wave readout ${width >= WAVES_ONE_LINE_MIN_WIDTH ? 'on the HUD line, ' : width >= ONE_LINE_MIN_WIDTH ? 'on a line of its own below the HUD line, ' : ''}never to the right of the readout`, async ({
      page,
    }) => {
      await openPaused(page);
      const { hud, perf, waves } = await measureBar(page);
      const label = `wave readout ${JSON.stringify(waves)}, readout ${JSON.stringify(perf)}, HUD ${JSON.stringify(hud)}`;

      // Readout keeps the right end (#228): on a shared line, the wave readout ends before it starts.
      if (sameLine(waves, perf)) expect(waves.x + waves.width, `${label}: left of the readout`).toBeLessThanOrEqual(perf.x);
      if (width >= WAVES_ONE_LINE_MIN_WIDTH) {
        expect(sameLine(waves, hud), `${label}: on the HUD line`).toBe(true);
      } else if (width >= ONE_LINE_MIN_WIDTH) {
        // Readout alone at the HUD line's end, wave readout on the line below (#276).
        expect(waves.y, `${label}: below the HUD line`).toBeGreaterThanOrEqual(Math.max(hud.y + hud.height, perf.y + perf.height));
      }
      // Below 1024 the line it lands on depends on the font: by 1023 it fits line one with macOS fonts, line two with Linux's.
    });
  });
}

/** Readout's widest text: hud.ts caps both rates at 999, and tabular digits make every three-digit number this wide (#627). */
const WIDEST_READOUT = '999';

// Fonts set how much of the line the readout gets: CI's macOS fonts leave it room that Linux's wider fallback doesn't (#627). 1439 and
// 1440 are the compact spacing's edges. @fonts: CI's Linux smoke job runs these on Linux fonts too (#629).
for (const width of [1440, 1439, 1280, 1279, ONE_LINE_MIN_WIDTH] as const) {
  test.describe(`top bar at ${width} wide with the readout at its widest`, { tag: '@fonts' }, () => {
    test.use({ viewport: { width, height: 720 } });

    test(`keeps the readout at the HUD line's right end${width >= WAVES_ONE_LINE_MIN_WIDTH ? ', the bar on one line' : ''}`, async ({
      page,
    }) => {
      await openPaused(page);
      const { bar, barPaddingRight, hud, perf, waves } = await measureBar(page, WIDEST_READOUT);
      const label = `readout ${JSON.stringify(perf)}, HUD ${JSON.stringify(hud)}, wave readout ${JSON.stringify(waves)}`;

      expect(sameLine(perf, hud), `${label}: on the HUD line`).toBe(true);
      expect(Math.abs(perf.x + perf.width - (bar.x + bar.width - barPaddingRight)), `${label}: right edge`).toBeLessThanOrEqual(
        TOLERANCE_PX,
      );
      if (width >= WAVES_ONE_LINE_MIN_WIDTH) {
        expect(sameLine(waves, hud), `${label}: wave readout on the HUD line`).toBe(true);
        expect(waves.x + waves.width, `${label}: wave readout left of the readout`).toBeLessThanOrEqual(perf.x);
      }
      await page.screenshot({ path: `test-results/top-bar-widest-readout-${width}.png` });
    });
  });
}

/**
 * Every box a change on the volcano meter could push: the bar, the HUD group, each stat, its value, each button. Not the FPS/UPS readout: the
 * hook steps thousands of ticks in single frames, so its numbers leave the range real play shows; perf-readout.spec.ts covers it.
 */
const measureItems = async (page: Page): Promise<Box[]> => {
  await nextFrames(page);
  return page
    .locator('.top-bar, .hud, .hud > *, .hud .hud-stat-value, .hud button')
    .evaluateAll((elements) =>
      elements.map((element) => {
        const { x, y, width: w, height: h } = element.getBoundingClientRect();
        return { x, y, width: w, height: h };
      }),
    );
};

// The meter reserves room for "99 / 99" (#443), so a single-digit fill, a two-digit one and the next threshold after an
// eruption all fit it. Seed 1's untouched game reaches 19 / 20 and first erupts on tick 6,250 (tests/sim/volcano.test.ts).
for (const width of [1280, 768] as const) {
  test.describe(`the volcano meter at ${width} wide`, () => {
    test.use({ viewport: { width, height: 720 } });

    test('nothing in the bar moves as the meter goes from 0 / 20 to two digits and across an eruption', async ({ page }) => {
      const errors = collectErrors(page);
      await openPaused(page);
      const meter = page.getByTestId('hud-volcano');
      await expect(meter).toHaveText('0 / 20');
      const start = await measureItems(page);

      const twoDigits = await stepUntilVolcano(page, { eruptions: 0, fill: 10 });
      expect(twoDigits.volcano.fill, 'seed 1 reaches a two-digit fill before erupting').toBeLessThan(20);
      await expect(meter).toHaveText(meterText(twoDigits.volcano));
      const atTwoDigits = await measureItems(page);

      const erupted = await stepUntilVolcano(page, { eruptions: 1, fill: 1 });
      expect(erupted.volcano).toMatchObject({ threshold: 25, eruptions: 1 });
      await expect(meter).toHaveText(meterText(erupted.volcano));
      await expect(page.getByTestId('hud-eruptions')).toHaveText('1');
      const afterEruption = await measureItems(page);
      await page.screenshot({ path: `test-results/top-bar-volcano-erupted-${width}.png` });

      expect(atTwoDigits, 'boxes at a two-digit fill against the start').toEqual(start);
      expect(afterEruption, 'boxes after the eruption against the start').toEqual(start);
      expect(errors).toEqual([]);
    });
  });
}

const pendingTile = (page: Page) => page.evaluate(() => window.__game?.build().pending?.tile ?? null);
const selection = (page: Page) => page.evaluate(() => window.__game?.selection() ?? null);

// 1280 is where the bar covers the framed core's top corner (#228); 1023 has the two-line bar.
for (const width of [1280, 1023] as const) {
  test.describe(`clicks around the top bar at ${width} wide`, () => {
    test.use({ viewport: { width, height: 720 } });

    test('a click on the map just below the bar places a tower there and then selects it; a click on the bar over the map does nothing', async ({
      page,
    }) => {
      const errors = collectErrors(page);
      await openPaused(page);
      const { bar } = await measureBar(page);
      const barBottom = bar.y + bar.height;
      const top = await screenOf(page, CORNER);
      const bottom = await screenOf(page, CORNER_FAR);
      expect(Math.abs(bottom.clientX - top.clientX), 'corner tile corners on one vertical line').toBeLessThan(1);
      const below = { clientX: top.clientX, clientY: Math.max(barBottom, top.clientY) + CLICK_OFFSET_PX };
      expect(below.clientY, 'click point inside the corner tile').toBeLessThan(bottom.clientY - CLICK_OFFSET_PX);

      await pickBuild(page, 'tower');

      if (top.clientY < barBottom - CLICK_OFFSET_PX) {
        // The bar's empty space and items block clicks (#228), so a tile half-hidden under it can't be built on.
        const under = { clientX: top.clientX, clientY: barBottom - CLICK_OFFSET_PX };
        await page.mouse.move(under.clientX, under.clientY);
        await nextFrames(page);
        await page.mouse.click(under.clientX, under.clientY);
        await nextFrames(page);
        expect(await pendingTile(page), 'click on the bar over the corner tile').toBeNull();
        await expectPlacing(page, 'tower');
      }

      await page.mouse.move(below.clientX, below.clientY);
      await nextFrames(page);
      await expect(page.locator('#game canvas')).toHaveCSS('cursor', 'crosshair');
      await page.mouse.click(below.clientX, below.clientY);
      await expect.poll(() => pendingTile(page)).toEqual(CORNER);

      // Only a landed tower is selectable.
      await page.evaluate((ticks) => window.__game?.step(ticks), TOWER_LANDING_TICKS + 1);
      await nextFrames(page);
      await page.mouse.click(below.clientX, below.clientY);
      await expect.poll(() => selection(page)).toMatchObject(CORNER_CENTRE);
      await page.screenshot({ path: `test-results/top-bar-click-${width}.png` });
      expect(errors).toEqual([]);
    });
  });
}

/** The tower panel's font size and box size: what the bar's narrow overrides must not change (#228). Position is right-anchored, so not compared. */
const measureTowerPanel = (page: Page): Promise<{ fontSize: string; width: number; height: number }> =>
  page.getByTestId('selection-panel').evaluate((element) => {
    const { width, height } = element.getBoundingClientRect();
    return { fontSize: getComputedStyle(element).fontSize, width, height };
  });

/**
 * Layout here follows width only (styles.css has no height queries), so this test keeps its widths and saves on height:
 * every round trip waits out a frame under software WebGL, and 540 has 75% of 720's pixels (#352). 540 still leaves
 * the corner tile's lower half below the one-line bar at 1280.
 */
const PANEL_TEST_HEIGHT = 540;

test('the tower panel keeps its size below 1024 wide: the narrow overrides apply only to the bar', async ({ page }) => {
  const errors = collectErrors(page);
  await page.setViewportSize({ width: 1280, height: PANEL_TEST_HEIGHT });
  await openPaused(page);
  const { bar } = await measureBar(page);
  // The corner tile below the bar, as in the click test above.
  const top = await screenOf(page, CORNER);
  const point = { clientX: top.clientX, clientY: Math.max(bar.y + bar.height, top.clientY) + CLICK_OFFSET_PX };

  await pickBuild(page, 'tower');
  await page.mouse.move(point.clientX, point.clientY);
  await nextFrames(page);
  await page.mouse.click(point.clientX, point.clientY);
  await expect.poll(() => pendingTile(page)).toEqual(CORNER);
  await page.evaluate((ticks) => window.__game?.step(ticks), TOWER_LANDING_TICKS + 1);
  await nextFrames(page);
  await page.mouse.click(point.clientX, point.clientY);
  await expect.poll(() => selection(page)).toMatchObject(CORNER_CENTRE);
  await expect(page.getByTestId('selection-panel')).toBeVisible();
  const wide = await measureTowerPanel(page);

  await resizeViewport(page, { width: 1023, height: PANEL_TEST_HEIGHT });
  await nextFrames(page);
  await expect(page.getByTestId('selection-panel')).toBeVisible();
  // The overrides do apply to the bar here, so this test would notice if the breakpoint stopped matching.
  await expect(page.getByTestId('top-bar')).toHaveCSS('font-size', '14px');
  expect(await measureTowerPanel(page), 'tower panel at 1023 against 1280').toEqual(wide);
  await page.screenshot({ path: 'test-results/top-bar-tower-panel-1023.png' });
  expect(errors).toEqual([]);
});

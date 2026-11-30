import { expect, test, type Locator, type Page } from '@playwright/test';
import type {} from '../../src/debug.ts';

interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

const TOLERANCE_PX = 0.5;
/** Narrowest width the HUD must fit in (#54). */
const MIN_SUPPORTED_WIDTH = 768;

// 400px is below the supported width: the HUD overflows right, and focusing or clicking a cut-off button used to scroll the page sideways (#38).
const VIEWPORTS = [
  { name: 'default', size: undefined },
  { name: '768px', size: { width: MIN_SUPPORTED_WIDTH, height: 720 } },
  { name: '400px', size: { width: 400, height: 720 } },
] as const;

function hudButtons(page: Page): ReadonlyMap<string, Locator> {
  return new Map([
    ['Pause', page.getByTestId('hud-pause')],
    ['×1', page.getByRole('button', { name: 'Speed 1', exact: true })],
    ['×2', page.getByRole('button', { name: 'Speed 2', exact: true })],
    ['×4', page.getByRole('button', { name: 'Speed 4', exact: true })],
    ['Restart', page.getByTestId('hud-restart')],
  ]);
}

async function measure(buttons: ReadonlyMap<string, Locator>): Promise<ReadonlyMap<string, Box>> {
  const boxes = new Map<string, Box>();
  for (const [name, button] of buttons) {
    const box = await button.boundingBox();
    if (box === null) throw new Error(`${name} button has no bounding box`);
    boxes.set(name, box);
  }
  return boxes;
}

const scrollOffsets = (page: Page) =>
  page.evaluate(() => ({
    'window.scrollX': window.scrollX,
    'documentElement.scrollLeft': document.documentElement.scrollLeft,
    'body.scrollLeft': document.body.scrollLeft,
  }));

/** Checks every HUD button against its box while running, and that nothing scrolled the page. */
async function expectUnmoved(
  page: Page,
  buttons: ReadonlyMap<string, Locator>,
  before: ReadonlyMap<string, Box>,
  when: string,
): Promise<void> {
  const after = await measure(buttons);
  for (const [name, box] of before) {
    const now = after.get(name);
    for (const key of ['x', 'y', 'width', 'height'] as const) {
      const drift = Math.abs((now?.[key] ?? Number.NaN) - box[key]);
      expect.soft(drift, `${name} button ${key} ${when}: ${box[key]} → ${now?.[key]}`).toBeLessThanOrEqual(TOLERANCE_PX);
    }
  }
  for (const [offset, value] of Object.entries(await scrollOffsets(page))) {
    expect.soft(value, `${offset} ${when}`).toBe(0);
  }
}

const isPaused = (page: Page) =>
  page.evaluate(() => {
    const game = window.__game;
    if (game === undefined) throw new Error('no __game');
    return game.hud().paused;
  });

async function openGame(page: Page): Promise<void> {
  await page.goto('/?debug=1&seed=1');
  await expect(page.locator('#game canvas')).toBeVisible();
  // HUD uses system-ui today; guard stays in case a web font is added, since labels measured before it swaps in would shift on their own.
  await page.evaluate(() => document.fonts.ready);
  await expect(page.getByTestId('hud-pause')).toHaveText('Pause');
}

for (const { name, size } of VIEWPORTS) {
  test.describe(`HUD at ${name} viewport`, () => {
    if (size !== undefined) test.use({ viewport: size });

    test('pausing and resuming with mouse clicks does not move any HUD button or scroll the page', async ({ page }) => {
      await openGame(page);
      const buttons = hudButtons(page);
      const pause = page.getByTestId('hud-pause');
      if (size !== undefined && size.width < MIN_SUPPORTED_WIDTH) {
        // Width comes from the HUD layout, not a fixed 400px: Pause always straddles the right edge, so the click lands on a cut-off button (#38) however wide the HUD grows.
        const box = await pause.boundingBox();
        if (box === null) throw new Error('Pause button has no bounding box');
        await page.setViewportSize({ width: Math.floor(box.x + box.width / 2), height: size.height });
      }
      const running = await measure(buttons);
      if (size !== undefined && size.width < MIN_SUPPORTED_WIDTH) {
        const viewport = page.viewportSize();
        if (viewport === null) throw new Error('no viewport size');
        const box = running.get('Pause');
        if (box === undefined) throw new Error('Pause button was not measured');
        // Guards against a HUD that moves on resize, which would turn this back into a fully visible click.
        expect(box.x, `Pause must start inside the ${viewport.width}px viewport`).toBeLessThan(viewport.width);
        expect(box.x + box.width, `Pause must end past the ${viewport.width}px viewport`).toBeGreaterThan(viewport.width);
      }

      await pause.click();
      await expect(pause).toHaveText('Resume');
      expect(await isPaused(page)).toBe(true);
      await expectUnmoved(page, buttons, running, 'after clicking Pause');
      await page.screenshot({ path: `test-results/hud-paused-${name}.png` });

      await pause.click();
      await expect(pause).toHaveText('Pause');
      expect(await isPaused(page)).toBe(false);
      await expectUnmoved(page, buttons, running, 'after clicking Resume');
    });

    // Keyboard focus scrolls a cut-off button into view much further than click() does: 301px against 68px at 400px wide.
    test('pausing with the keyboard and tabbing through the HUD does not move any HUD button or scroll the page', async ({
      page,
    }) => {
      await openGame(page);
      const buttons = hudButtons(page);
      const pause = page.getByTestId('hud-pause');
      const running = await measure(buttons);
      if (size !== undefined && size.width < MIN_SUPPORTED_WIDTH) {
        const restart = running.get('Restart');
        if (restart === undefined) throw new Error('Restart button was not measured');
        expect(restart.x + restart.width, `HUD must overflow at ${size.width}px for this test to mean anything`).toBeGreaterThan(
          size.width,
        );
      }

      await page.keyboard.press('Tab');
      await expect(pause).toBeFocused();
      await expectUnmoved(page, buttons, running, 'after tabbing to Pause');

      await page.keyboard.press('Space');
      await expect(pause).toHaveText('Resume');
      expect(await isPaused(page)).toBe(true);
      await expectUnmoved(page, buttons, running, 'after pausing with Space');

      await page.keyboard.press('Space');
      await expect(pause).toHaveText('Pause');
      expect(await isPaused(page)).toBe(false);
      await expectUnmoved(page, buttons, running, 'after resuming with Space');

      for (const [label, button] of [...buttons].slice(1)) {
        await page.keyboard.press('Tab');
        await expect(button).toBeFocused();
        await expectUnmoved(page, buttons, running, `after tabbing to ${label}`);
      }
    });

    if (size === undefined || size.width >= MIN_SUPPORTED_WIDTH) {
      test('every HUD element is fully inside the viewport', async ({ page }) => {
        await openGame(page);
        const viewport = page.viewportSize();
        if (viewport === null) throw new Error('no viewport size');

        const elements = page.locator('.hud, .hud > *, .hud button');
        const count = await elements.count();
        expect(count).toBeGreaterThan(0);
        for (let i = 0; i < count; i++) {
          const element = elements.nth(i);
          const box = await element.boundingBox();
          const label = await element.evaluate(
            (el) => el.getAttribute('aria-label') ?? `${el.tagName.toLowerCase()} "${el.textContent?.trim() ?? ''}"`,
          );
          if (box === null) throw new Error(`${label} has no bounding box`);
          expect.soft(box.x, `${label} left edge`).toBeGreaterThanOrEqual(0);
          expect.soft(box.y, `${label} top edge`).toBeGreaterThanOrEqual(0);
          expect.soft(box.x + box.width, `${label} right edge`).toBeLessThanOrEqual(viewport.width);
          expect.soft(box.y + box.height, `${label} bottom edge`).toBeLessThanOrEqual(viewport.height);
        }
      });
    }
  });
}

import { expect, test, type ElementHandle, type Locator, type Page } from '@playwright/test';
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
    // Build menu trigger comes after Restart in the bar since #254. Its items use roving focus, so Tab skips them.
    ['Build', page.getByTestId('hud-build-menu')],
  ]);
}

type HudHandles = ReadonlyMap<string, ElementHandle<SVGElement | HTMLElement>>;

async function resolveHandles(buttons: ReadonlyMap<string, Locator>): Promise<HudHandles> {
  const handles = new Map<string, ElementHandle<SVGElement | HTMLElement>>();
  for (const [name, button] of buttons) {
    const handle = await button.elementHandle();
    if (handle === null) throw new Error(`${name} button not found`);
    handles.set(name, handle);
  }
  return handles;
}

interface Snapshot {
  readonly boxes: ReadonlyMap<string, Box>;
  readonly scroll: Readonly<Record<string, number>>;
}

// One page round trip per snapshot, not one per button: under CI's software WebGL each round trip waits out a frame, and per-button boundingBox() calls pushed the default-viewport keyboard test past its 30s timeout.
async function snapshot(page: Page, handles: HudHandles): Promise<Snapshot> {
  const { rects, scroll } = await page.evaluate(
    (elements) => ({
      rects: elements.map((element) => {
        const { x, y, width, height } = element.getBoundingClientRect();
        return { x, y, width, height };
      }),
      scroll: {
        'window.scrollX': window.scrollX,
        'documentElement.scrollLeft': document.documentElement.scrollLeft,
        'body.scrollLeft': document.body.scrollLeft,
      },
    }),
    [...handles.values()],
  );
  const boxes = new Map<string, Box>();
  for (const [i, name] of [...handles.keys()].entries()) {
    const rect = rects.at(i);
    if (rect === undefined) throw new Error(`${name} button was not measured`);
    boxes.set(name, rect);
  }
  return { boxes, scroll };
}

/** Checks every HUD button against its box while running, and that nothing scrolled the page. */
async function expectUnmoved(
  page: Page,
  handles: HudHandles,
  before: ReadonlyMap<string, Box>,
  when: string,
): Promise<void> {
  const { boxes: after, scroll } = await snapshot(page, handles);
  for (const [name, box] of before) {
    const now = after.get(name);
    for (const key of ['x', 'y', 'width', 'height'] as const) {
      const drift = Math.abs((now?.[key] ?? Number.NaN) - box[key]);
      expect.soft(drift, `${name} button ${key} ${when}: ${box[key]} → ${now?.[key]}`).toBeLessThanOrEqual(TOLERANCE_PX);
    }
  }
  for (const [offset, value] of Object.entries(scroll)) {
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
      const handles = await resolveHandles(buttons);
      const running = (await snapshot(page, handles)).boxes;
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
      await expectUnmoved(page, handles, running, 'after clicking Pause');
      await page.screenshot({ path: `test-results/hud-paused-${name}.png` });

      await pause.click();
      await expect(pause).toHaveText('Pause');
      expect(await isPaused(page)).toBe(false);
      await expectUnmoved(page, handles, running, 'after clicking Resume');
    });

    // Keyboard focus scrolls a cut-off button into view much further than click() does: 301px against 68px at 400px wide.
    test('pausing with the keyboard and tabbing through the HUD does not move any HUD button or scroll the page', async ({
      page,
    }) => {
      await openGame(page);
      const buttons = hudButtons(page);
      const pause = page.getByTestId('hud-pause');
      const handles = await resolveHandles(buttons);
      const running = (await snapshot(page, handles)).boxes;
      if (size !== undefined && size.width < MIN_SUPPORTED_WIDTH) {
        const restart = running.get('Restart');
        if (restart === undefined) throw new Error('Restart button was not measured');
        expect(restart.x + restart.width, `HUD must overflow at ${size.width}px for this test to mean anything`).toBeGreaterThan(
          size.width,
        );
      }

      await page.keyboard.press('Tab');
      await expect(pause).toBeFocused();
      await expectUnmoved(page, handles, running, 'after tabbing to Pause');

      await page.keyboard.press('Space');
      await expect(pause).toHaveText('Resume');
      expect(await isPaused(page)).toBe(true);
      await expectUnmoved(page, handles, running, 'after pausing with Space');

      await page.keyboard.press('Space');
      await expect(pause).toHaveText('Pause');
      expect(await isPaused(page)).toBe(false);
      await expectUnmoved(page, handles, running, 'after resuming with Space');

      for (const [label, button] of [...buttons].slice(1)) {
        await page.keyboard.press('Tab');
        await expect(button).toBeFocused();
        await expectUnmoved(page, handles, running, `after tabbing to ${label}`);
      }
    });

    if (size === undefined || size.width >= MIN_SUPPORTED_WIDTH) {
      test('the top bar and every HUD and readout element are fully inside the viewport', async ({ page }) => {
        await openGame(page);
        const viewport = page.viewportSize();
        if (viewport === null) throw new Error('no viewport size');

        // One round trip for all elements, for the same reason as snapshot().
        // The closed Build menu is hidden and has no box; build-menu.spec.ts measures it open.
        const measured = await page
          .locator('.top-bar, .top-bar > *, .hud > *, .hud button, .perf > *')
          .filter({ visible: true })
          .evaluateAll((elements) =>
          elements.map((el) => {
            const { x, y, width, height } = el.getBoundingClientRect();
            return {
              label: el.getAttribute('aria-label') ?? `${el.tagName.toLowerCase()} "${el.textContent?.trim() ?? ''}"`,
              box: el.getClientRects().length === 0 ? null : { x, y, width, height },
            };
          }),
        );
        expect(measured.length).toBeGreaterThan(0);
        for (const { label, box } of measured) {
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

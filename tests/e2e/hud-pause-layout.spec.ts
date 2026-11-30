import { expect, test, type Locator, type Page } from '@playwright/test';
import type {} from '../../src/debug.ts';

interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

const TOLERANCE_PX = 0.5;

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

function expectUnmoved(before: ReadonlyMap<string, Box>, after: ReadonlyMap<string, Box>, when: string): void {
  for (const [name, box] of before) {
    const now = after.get(name);
    for (const key of ['x', 'y', 'width', 'height'] as const) {
      const drift = Math.abs((now?.[key] ?? Number.NaN) - box[key]);
      expect.soft(drift, `${name} button ${key} ${when}: ${box[key]} → ${now?.[key]}`).toBeLessThanOrEqual(TOLERANCE_PX);
    }
  }
}

const isPaused = (page: Page) =>
  page.evaluate(() => {
    const game = window.__game;
    if (game === undefined) throw new Error('no __game');
    return game.hud().paused;
  });

test('pausing and resuming through the HUD button does not move any HUD button', async ({ page }) => {
  await page.goto('/?debug=1&seed=1');
  await expect(page.locator('#game canvas')).toBeVisible();
  // HUD uses system-ui today; guard stays in case a web font is added, since labels measured before it swaps in would shift on their own.
  await page.evaluate(() => document.fonts.ready);

  const buttons = hudButtons(page);
  const pause = page.getByTestId('hud-pause');
  await expect(pause).toHaveText('Pause');
  const running = await measure(buttons);

  await pause.click();
  await expect(pause).toHaveText('Resume');
  expect(await isPaused(page)).toBe(true);
  expectUnmoved(running, await measure(buttons), 'after pausing');
  await page.screenshot({ path: 'test-results/hud-paused.png' });

  await pause.click();
  await expect(pause).toHaveText('Pause');
  expect(await isPaused(page)).toBe(false);
  expectUnmoved(running, await measure(buttons), 'after resuming');
});

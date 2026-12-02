import { expect, test, type Page } from '@playwright/test';
import type {} from '../../src/debug.ts';
import { parkMouse } from './mouse.ts';

function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  return errors;
}

const tick = (page: Page): Promise<number> => page.evaluate(() => window.__game?.hud().tick ?? -1);

test('the page loads with game and UI roots and no errors', async ({ page }) => {
  const errors = collectErrors(page);

  await page.goto('/');

  await expect(page.locator('#game')).toBeAttached();
  await expect(page.locator('#ui')).toBeAttached();
  expect(errors).toEqual([]);
});

// Real time on purpose (#368): the loop advancing unpaused, and pause holding it, is what this checks.
test('the game runs, and pausing stops the clock', async ({ page }) => {
  const errors = collectErrors(page);

  await page.goto('/?debug=1&seed=1');

  await expect(page.locator('#game canvas')).toBeVisible();
  await parkMouse(page);
  await expect.poll(() => tick(page)).toBeGreaterThan(10);
  await expect(page.getByTestId('hud-time')).toHaveText(/^\d{2,}:\d{2}$/);

  await page.getByRole('button', { name: 'Pause' }).click();
  await expect(page.getByRole('button', { name: 'Resume' })).toBeVisible();
  const pausedAt = await tick(page);
  await page.waitForTimeout(500);
  expect(await tick(page)).toBe(pausedAt);

  await page.getByRole('button', { name: 'Resume' }).click();
  await expect.poll(() => tick(page)).toBeGreaterThan(pausedAt);
  expect(errors).toEqual([]);
});

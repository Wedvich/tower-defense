import { expect, test } from '@playwright/test';

test('the page loads with game and UI roots and no errors', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });

  await page.goto('/');

  await expect(page.locator('#game')).toBeAttached();
  await expect(page.locator('#ui')).toBeAttached();
  expect(errors).toEqual([]);
});

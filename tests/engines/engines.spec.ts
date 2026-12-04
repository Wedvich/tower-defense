import { expect, test } from '@playwright/test';
import { ENGINE_HASH_TICKS, EXPECTED_BIGMAP_HASH } from './bigmapHash.ts';

// The same check the Node test runs in bigmapHash.test.ts, here in each project's browser engine.
test(`gives the pinned bigmap world hash after ${ENGINE_HASH_TICKS} ticks`, async ({ page, browserName }) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  await page.goto('/');
  const result = page.locator('#result:is([data-hash], [data-error])');
  await result.waitFor({ state: 'attached', timeout: 100_000 });

  expect(pageErrors, 'page errors').toEqual([]);
  expect(await result.getAttribute('data-error'), 'scenario error').toBeNull();
  const ms = await result.getAttribute('data-ms');
  const version = page.context().browser()?.version() ?? 'unknown version';
  console.log(`[${browserName} ${version}] ${ENGINE_HASH_TICKS} ticks in ${ms} ms`);
  expect(await result.getAttribute('data-hash')).toBe(EXPECTED_BIGMAP_HASH);
});

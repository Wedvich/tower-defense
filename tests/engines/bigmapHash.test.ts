import { expect, it } from 'vitest';
import { bigmapHash, ENGINE_HASH_TICKS, EXPECTED_BIGMAP_HASH } from './bigmapHash.ts';

// The same check the browsers run in engines.spec.ts, here in Node's V8.
it(`gives the pinned bigmap world hash in Node after ${ENGINE_HASH_TICKS} ticks`, () => {
  expect(bigmapHash()).toBe(EXPECTED_BIGMAP_HASH);
}, 120_000);

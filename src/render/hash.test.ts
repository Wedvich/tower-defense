import { describe, expect, it } from 'vitest';
import { tileHash } from './hash.ts';

describe('tileHash', () => {
  it('is stable, in [0, 1), and spread evenly over a field of tiles', () => {
    const buckets = new Array<number>(10).fill(0);
    for (let y = 0; y < 60; y++) {
      for (let x = 0; x < 60; x++) {
        const value = tileHash(x, y);
        expect(value).toBe(tileHash(x, y));
        expect(value).toBeGreaterThanOrEqual(0);
        expect(value).toBeLessThan(1);
        const bucket = Math.floor(value * 10);
        buckets[bucket] = (buckets[bucket] ?? 0) + 1;
      }
    }
    // 3600 tiles over 10 buckets: each within ±20% of 360.
    for (const count of buckets) expect(Math.abs(count - 360)).toBeLessThan(72);
  });

  it('gives unrelated values for neighbouring tiles and for different salts', () => {
    expect(tileHash(3, 4)).not.toBe(tileHash(4, 3));
    expect(tileHash(3, 4)).not.toBe(tileHash(3, 5));
    expect(tileHash(3, 4, 1)).not.toBe(tileHash(3, 4, 2));
  });
});

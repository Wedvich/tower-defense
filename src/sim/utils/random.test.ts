import { describe, expect, it } from 'vitest';
import { createRngState, nextFloat, nextInt } from './random.ts';

function sequence(seed: number, length: number): number[] {
  const rng = createRngState(seed);
  return Array.from({ length }, () => nextFloat(rng));
}

describe('random', () => {
  it('is reproducible for a seed and differs between seeds', () => {
    expect(sequence(42, 20)).toEqual(sequence(42, 20));
    expect(sequence(1, 20)).not.toEqual(sequence(2, 20));
  });

  it('keeps its whole state as JSON-safe numbers, so a copy continues the same sequence', () => {
    const rng = createRngState(7);
    nextFloat(rng);
    const copy = JSON.parse(JSON.stringify(rng));
    expect(nextFloat(copy)).toBe(nextFloat(rng));
  });

  it('draws floats in [0, 1) and ints in [min, maxExclusive)', () => {
    const rng = createRngState(3);
    const ints = new Set<number>();
    for (let i = 0; i < 1000; i++) {
      const float = nextFloat(rng);
      expect(float).toBeGreaterThanOrEqual(0);
      expect(float).toBeLessThan(1);
      ints.add(nextInt(rng, -2, 3));
    }
    expect([...ints].sort((a, b) => a - b)).toEqual([-2, -1, 0, 1, 2]);
  });
});

/**
 * Seeded randomness (mulberry32). The state is one uint32, so it serializes with the world.
 * The only source of randomness in the simulation.
 */

export type RngState = { seed: number; state: number };

export function createRngState(seed: number): RngState {
  return { seed: seed >>> 0, state: seed >>> 0 };
}

/** Uniform uint32. Advances the state. */
export function nextUint32(rng: RngState): number {
  rng.state = (rng.state + 0x6d2b79f5) >>> 0;
  let t = rng.state;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return (t ^ (t >>> 14)) >>> 0;
}

/** Uniform in [0, 1). */
export function nextFloat(rng: RngState): number {
  return nextUint32(rng) / 4294967296; // 2^32
}

/** Uniform integer in [min, maxExclusive). */
export function nextInt(rng: RngState, min: number, maxExclusive: number): number {
  return min + Math.floor(nextFloat(rng) * (maxExclusive - min));
}

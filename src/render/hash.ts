/**
 * A fixed value in [0, 1) for integer tile `(x, y)` and `salt`, for render-side variation (tint jitter, prop
 * placement). Same inputs, same value, on every run and machine: never the sim's `Rng` or `Math.random`, so
 * screenshots stay stable. A different `salt` gives an independent value for the same tile.
 */
export function tileHash(x: number, y: number, salt = 0): number {
  // Integer mix (a murmur3-style finaliser) of the three inputs; Math.imul keeps it in 32 bits.
  let h = Math.imul(x | 0, 0x27d4eb2d) ^ Math.imul(y | 0, 0x165667b1) ^ Math.imul(salt | 0, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 0x1_0000_0000;
}

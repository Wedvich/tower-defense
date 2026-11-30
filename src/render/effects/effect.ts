import type { Object3D } from 'three';

/** Pooled, reusable effect instance. Built once, restarted for every event it plays. */
export interface Effect {
  /** Root added to the scene while the effect plays. */
  readonly object: Object3D;
  /** Resets to the first frame at sim ground position `(x, y)`; `seed` varies the shape. */
  start(x: number, y: number, seed: number): void;
  /** Advances by game seconds; false once finished. */
  update(gameSeconds: number): boolean;
}

/** Deterministic 0..1 sequence from an integer seed (mulberry32): variety without Math.random, stable in tests. */
export function sequence(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * `start` → 1 → 0 pop: rises over the first `peak` of `t`, falls over the rest. A non-zero `start`
 * makes the first frame already a burst: an effect that replaces a vanished object (a bolt that
 * hit) must not draw at scale 0 for a frame, or the impact point blinks empty.
 */
export function pop(t: number, peak: number, start = 0): number {
  if (t < 0 || t >= 1) return 0;
  return t < peak ? start + ((1 - start) * t) / peak : 1 - (t - peak) / (1 - peak);
}

/**
 * The fog pass's own timer inside render (#461). The fog is flat scene geometry that `WorldView` owns privately
 * (docs/architecture/rendering.md), so the page can't call it apart from the rest of the frame. Instead it wraps the
 * per-frame methods of `FogLayer` and `FogReveal` on their prototypes, as `countOwners` in `bench.ts` hooks Three.js,
 * and adds up the time spent in them. Nothing in `src/` changes. A `--base` older than the fog (#456) has no
 * `src/render/fog.ts`, so `run.mjs` builds that side with `no-fog.ts` in this file's place.
 *
 * What it holds: re-baking the mask and rebuilding the meshes (`update`, on a change or during a reveal), the reveal's
 * bookkeeping, the culling of the fog's meshes, and per enemy the cover check and the presence splat for the glow.
 * What it can't: the sim's `inFog` checks in `EntitySync` and for effects (a module export, not a method), Three.js's
 * submission of the fog's draw calls, and the GPU's fill of them, which no CPU timer sees. The fog's draw calls are
 * the `fog` owner in `drawStats`.
 */
import { FogLayer, FogReveal } from '../../../src/render/fog.ts';
import type { BenchFogTimer, FogSpent } from './no-fog.ts';

export type { BenchFogTimer, FogSpent } from './no-fog.ts';

/** `FogLayer`'s methods `WorldView` and `EntitySync` call each frame, or on a change. */
const LAYER_METHODS = ['update', 'cull', 'cover', 'hidden', 'beginPresence', 'endPresence'] as const satisfies readonly (keyof FogLayer)[];

/** `FogReveal`'s methods `WorldView.update` calls each frame. */
const REVEAL_METHODS = ['handle', 'changed', 'regions'] as const satisfies readonly (keyof FogReveal)[];

export const HAS_FOG = true;

interface Spent {
  ms: number;
  calls: number;
}

/**
 * Replaces `proto[name]` with a timed copy that adds to `spent`; returns a function that puts the original back.
 * None of the wrapped methods calls another, so the times don't nest.
 */
function timeMethod(proto: object, name: string, spent: Spent): () => void {
  const descriptor = Object.getOwnPropertyDescriptor(proto, name);
  const original: unknown = descriptor?.value;
  if (descriptor === undefined || typeof original !== 'function') throw new Error(`src/render/fog.ts moved ${name}`);
  Object.defineProperty(proto, name, {
    ...descriptor,
    value: function timed(this: unknown, ...args: unknown[]): unknown {
      const t = performance.now();
      try {
        return Reflect.apply(original, this, args);
      } finally {
        spent.ms += performance.now() - t;
        spent.calls++;
      }
    },
  });
  return () => Object.defineProperty(proto, name, descriptor);
}

/**
 * Starts timing every fog layer's and reveal's methods. Each wrapped call costs two `performance.now()` calls more
 * than it would, so `calls` says how much of `ms` is the timer's own; most are the per-enemy cover checks.
 */
export function startFogTimer(): BenchFogTimer | undefined {
  const spent: Spent = { ms: 0, calls: 0 };
  const restore = [
    ...LAYER_METHODS.map((name) => timeMethod(FogLayer.prototype, name, spent)),
    ...REVEAL_METHODS.map((name) => timeMethod(FogReveal.prototype, name, spent)),
  ];
  return {
    take(): FogSpent {
      const taken = { ms: spent.ms, calls: spent.calls };
      spent.ms = 0;
      spent.calls = 0;
      return taken;
    },
    stop(): void {
      for (const undo of restore) undo();
    },
  };
}

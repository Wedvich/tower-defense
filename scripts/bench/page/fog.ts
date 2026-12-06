/**
 * The fog pass's own timer inside render (#461). The fog is flat scene geometry that `WorldView` owns privately
 * (docs/architecture/rendering.md), so the page can't call it apart from the rest of the frame. Instead it wraps the
 * per-frame methods of `FogLayer` and `FogReveal` on their prototypes, as `countOwners` in `bench.ts` hooks Three.js,
 * and adds up the time spent in them. Nothing in `src/` changes. A `--base` older than the fog (#456) has no
 * `src/render/fog.ts`, so `run.mjs` builds that side with `no-fog.ts` in this file's place.
 *
 * What it holds: re-baking the mask and rebuilding the meshes (`update`, on a change or during a reveal), the reveal's
 * bookkeeping, the culling of the fog's meshes, and per enemy the cover check and the dot for each hidden one.
 * What it can't: the sim's `inFog` checks in `EntitySync` and for effects (a module export, not a method), Three.js's
 * submission of the fog's draw calls, and the GPU's fill of them, which no CPU timer sees. The fog's draw calls are
 * the `fog` owner in `drawStats`.
 */
import { FogLayer, FogReveal } from '../../../src/render/fog.ts';
import type { BenchFogTimer, FogSpent } from './no-fog.ts';

export type { BenchFogTimer, FogSpent } from './no-fog.ts';

/** `FogLayer`'s methods `WorldView` and `EntitySync` call each frame, or on a change. */
export const LAYER_METHODS = ['update', 'cull', 'cover', 'hidden', 'beginDots', 'endDots'] as const satisfies readonly (keyof FogLayer)[];

/**
 * Per-frame methods a `--base`'s `FogLayer` had before the head's: #459's presence splat, which #573 replaced with the
 * dots. `run.mjs` copies this file onto the base's `src/`, so the timer must also fit an older `FogLayer`.
 */
const OLDER_LAYER_METHODS = ['beginPresence', 'endPresence'] as const;

/**
 * The per-frame methods of `proto` to time: `LAYER_METHODS` and `OLDER_LAYER_METHODS`, less any it doesn't have, so
 * each side of a paired bench times its own full set. A method still reachable but not its own (moved to a base class
 * or an accessor) stays in, so `timeMethod` reports the move rather than the timer missing it.
 */
export function layerMethods(proto: object): readonly string[] {
  return [...LAYER_METHODS, ...OLDER_LAYER_METHODS].filter((name) => name in proto);
}

/** `FogReveal`'s methods `WorldView.update` calls each frame. */
export const REVEAL_METHODS = ['handle', 'changed', 'regions'] as const satisfies readonly (keyof FogReveal)[];

export const HAS_FOG = true;

export interface Spent {
  ms: number;
  calls: number;
}

/**
 * Calibration size. Firefox and WebKit clamp `performance.now()` to tens of µs, so a ~0.05 µs span reads one tick now
 * and then; 20,000 calls a batch cross a few dozen ticks. The median batch drops a GC or interrupt landing in one.
 */
const CALIBRATION_BATCHES = 9;
const CALIBRATION_CALLS = 20_000;

/** What the timer reads; `performance` itself in the bench, so the timed span holds the same call as before. */
export interface Clock {
  now(): number;
}

/** The wrappers `timeMethod` has made. */
const WRAPPED = new WeakSet<object>();

class Empty {
  run(): void {}
}

/**
 * Replaces `proto[name]` with a timed copy that adds to `spent`; returns a function that puts the original back.
 * None of the wrapped methods calls another, so the times don't nest.
 */
export function timeMethod(proto: object, name: string, spent: Spent, clock: Clock = performance): () => void {
  const descriptor = Object.getOwnPropertyDescriptor(proto, name);
  const original: unknown = descriptor?.value;
  if (descriptor === undefined || typeof original !== 'function') throw new Error(`src/render/fog.ts moved ${name}`);
  // A pass that didn't `stop` its timer would leave this wrapped, and the next would time every call twice.
  if (WRAPPED.has(original)) throw new Error(`${name} is timed already: a fog timer wasn't stopped`);
  const timed = function timed(this: unknown, ...args: unknown[]): unknown {
    const t = clock.now();
    try {
      return Reflect.apply(original, this, args);
    } finally {
      spent.ms += clock.now() - t;
      spent.calls++;
    }
  };
  WRAPPED.add(timed);
  Object.defineProperty(proto, name, { ...descriptor, value: timed });
  return () => Object.defineProperty(proto, name, descriptor);
}

/**
 * The timer's own cost inside each timed span, ms per call: the second `performance.now()`, `Reflect.apply` and the
 * rest args, measured on the same wrapper around an empty method. In a tight loop the wrapper runs warm, so this is if
 * anything low and the fog's net time an upper bound.
 */
export function wrapperOverheadMs(clock: Clock = performance): number {
  const spent: Spent = { ms: 0, calls: 0 };
  const undo = timeMethod(Empty.prototype, 'run', spent, clock);
  try {
    const empty = new Empty();
    const perCall: number[] = [];
    // Batch -1 warms the JIT and isn't kept.
    for (let batch = -1; batch < CALIBRATION_BATCHES; batch++) {
      spent.ms = 0;
      spent.calls = 0;
      for (let i = 0; i < CALIBRATION_CALLS; i++) empty.run();
      if (batch >= 0) perCall.push(spent.ms / spent.calls);
    }
    perCall.sort((a, b) => a - b);
    return perCall[(perCall.length - 1) / 2] ?? 0;
  } finally {
    undo();
  }
}

/**
 * Calibrates the wrapper (`overheadMs`), then starts timing every fog layer's and reveal's methods. The fog's own time
 * in a frame is `ms - calls * overheadMs`; most calls are the per-enemy cover checks. If a method can't be wrapped,
 * the ones already wrapped are put back before the error goes on. A layer method the base lacks is skipped, as in
 * `layerMethods`.
 */
export function startFogTimer(): BenchFogTimer | undefined {
  const overheadMs = wrapperOverheadMs();
  const spent: Spent = { ms: 0, calls: 0 };
  const restore: (() => void)[] = [];
  const stop = (): void => {
    for (const undo of restore.splice(0)) undo();
  };
  try {
    for (const name of layerMethods(FogLayer.prototype)) restore.push(timeMethod(FogLayer.prototype, name, spent));
    for (const name of REVEAL_METHODS) restore.push(timeMethod(FogReveal.prototype, name, spent));
  } catch (error) {
    stop();
    throw error;
  }
  return {
    overheadMs,
    take(): FogSpent {
      const taken = { ms: spent.ms, calls: spent.calls };
      spent.ms = 0;
      spent.calls = 0;
      return taken;
    },
    stop,
  };
}

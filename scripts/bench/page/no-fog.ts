/**
 * `fog.ts` for a `--base` older than the fog (#456): `run.mjs` copies this over it when the base has no
 * `src/render/fog.ts`. That side has no fog pass, so it records no fog timer at all, and its tables read '–' there.
 * Imports nothing from `src/`, so it builds against any base.
 */

/** The fog's CPU time, timer included, and wrapped calls since the last `take`. */
export interface FogSpent {
  readonly ms: number;
  readonly calls: number;
}

/** Times the fog pass inside render (`fog.ts`); `stop` puts the fog's own methods back. */
export interface BenchFogTimer {
  /** The timer's own cost inside each timed span, ms per wrapped call, calibrated when the timer starts. */
  readonly overheadMs: number;
  take(): FogSpent;
  stop(): void;
}

/** False here; `info()` records it, so a result file says whether its frames had a fog pass. */
export const HAS_FOG = false;

export function startFogTimer(): BenchFogTimer | undefined {
  return undefined;
}

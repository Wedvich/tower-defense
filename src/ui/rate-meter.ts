/** Fresh numbers this often, averaged over the last `WINDOW_BUCKETS` refreshes (about a second). */
export const REFRESH_MS = 500;
const WINDOW_BUCKETS = 2;
/** A gap this long means the page was hidden or stalled; averaging across it would show a bogus dip. */
const STALL_MS = 1000;

export interface Rates {
  /** Samples (frames) per real second. */
  readonly fps: number;
  /** Sim ticks that ran per real second. */
  readonly ups: number;
}

export interface RateMeter {
  /** Call once per frame with the current tick. Returns new rates when it's time to refresh the display. */
  sample(tick: number): Rates | undefined;
}

interface Bucket {
  readonly ms: number;
  readonly frames: number;
  readonly ticks: number;
}

export function createRateMeter(now: () => number): RateMeter {
  let buckets: readonly Bucket[] = [];
  let bucketStart = 0;
  let frames = 0;
  let ticks = 0;
  let lastTick: number | undefined;
  let lastTime = 0;

  return {
    sample(tick) {
      const time = now();
      if (lastTick === undefined || time - lastTime > STALL_MS) {
        buckets = [];
        bucketStart = time;
        frames = 0;
        ticks = 0;
        lastTick = tick;
        lastTime = time;
        return undefined;
      }

      // Restart puts the tick back to 0, so a backwards step means the new world has run `tick` ticks so far.
      ticks += tick < lastTick ? tick : tick - lastTick;
      frames += 1;
      lastTick = tick;
      lastTime = time;
      if (time - bucketStart < REFRESH_MS) return undefined;

      buckets = [...buckets.slice(1 - WINDOW_BUCKETS), { ms: time - bucketStart, frames, ticks }];
      bucketStart = time;
      frames = 0;
      ticks = 0;

      const total = buckets.reduce(
        (sum, bucket) => ({ ms: sum.ms + bucket.ms, frames: sum.frames + bucket.frames, ticks: sum.ticks + bucket.ticks }),
        { ms: 0, frames: 0, ticks: 0 },
      );
      return {
        fps: Math.round((total.frames * 1000) / total.ms),
        ups: Math.round((total.ticks * 1000) / total.ms),
      };
    },
  };
}

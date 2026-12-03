/**
 * The minimap's leak pings: one ring per `enemyLeaked`, alive for `PING_SECONDS` of real time. A fixed buffer, oldest
 * first, so a burst of leaks can't grow it and a frame allocates nothing.
 */

/** How long a ping lives, in real seconds. */
export const PING_SECONDS = 1.5;
/** Live pings at most; a leak past the cap replaces the oldest. */
export const MAX_PINGS = 32;

/** Fields per ping in the buffer: tile x, tile y, real time it started. */
const STRIDE = 3;

export interface PingView {
  x: number;
  y: number;
  /** 0 when the ping starts, towards 1 as it ends. */
  progress: number;
}

export interface LeakPings {
  /** Live pings, as of the last `prune`. */
  readonly count: number;
  /** Starts a ping at tile `x, y` at real time `now`, in seconds. */
  add(x: number, y: number, now: number): void;
  /** Drops every ping whose lifetime has passed by real time `now`. */
  prune(now: number): void;
  /** Writes ping `index` (0 is the oldest) as of real time `now` into `out`. */
  read(index: number, now: number, out: PingView): PingView;
  clear(): void;
}

export function createLeakPings(): LeakPings {
  const buffer = new Float64Array(MAX_PINGS * STRIDE);
  let count = 0;

  function dropOldest(dropped: number): void {
    buffer.copyWithin(0, dropped * STRIDE, count * STRIDE);
    count -= dropped;
  }

  return {
    get count() {
      return count;
    },
    add(x, y, now) {
      if (count === MAX_PINGS) dropOldest(1);
      const at = count * STRIDE;
      buffer[at] = x;
      buffer[at + 1] = y;
      buffer[at + 2] = now;
      count++;
    },
    prune(now) {
      // Every ping lives as long and real time only grows, so the expired ones are all at the front.
      let expired = 0;
      while (expired < count && now - (buffer[expired * STRIDE + 2] ?? now) >= PING_SECONDS) expired++;
      if (expired > 0) dropOldest(expired);
    },
    read(index, now, out) {
      const at = index * STRIDE;
      out.x = buffer[at] ?? 0;
      out.y = buffer[at + 1] ?? 0;
      out.progress = Math.min(1, Math.max(0, (now - (buffer[at + 2] ?? now)) / PING_SECONDS));
      return out;
    },
    clear() {
      count = 0;
    },
  };
}

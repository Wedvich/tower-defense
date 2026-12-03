/**
 * The minimap's pings: a ring where a lane opens or the volcano erupts, alive for `PING_SECONDS` of real time. A fixed
 * buffer, oldest first, so a burst of events can't grow it and a frame allocates nothing.
 */

/** How long a ping lives, in real seconds. */
export const PING_SECONDS = 1.5;
/** Live pings at most; a ping past the cap replaces the oldest. */
export const MAX_PINGS = 32;

/** What a ping marks, which sets its radius and colour. Values index per-kind tables, so they stay 0, 1, … */
export const PING_KINDS = { lane: 0, eruption: 1 } as const;
export type PingKind = (typeof PING_KINDS)[keyof typeof PING_KINDS];

/** Fields per ping in the buffer: tile x, tile y, real time it started, kind. */
const STRIDE = 4;

export interface PingView {
  x: number;
  y: number;
  /** 0 when the ping starts, towards 1 as it ends. */
  progress: number;
  kind: PingKind;
}

export interface MinimapPings {
  /** Live pings, as of the last `prune`. */
  readonly count: number;
  /** Live pings of one kind, as of the last `prune`. */
  countOf(kind: PingKind): number;
  /** Starts a `kind` ping at tile `x, y` at real time `now`, in seconds. */
  add(kind: PingKind, x: number, y: number, now: number): void;
  /** Drops every ping whose lifetime has passed by real time `now`. */
  prune(now: number): void;
  /** Writes ping `index` (0 is the oldest) as of real time `now` into `out`. */
  read(index: number, now: number, out: PingView): PingView;
  clear(): void;
}

export function createMinimapPings(): MinimapPings {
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
    countOf(kind) {
      let matching = 0;
      for (let i = 0; i < count; i++) if (buffer[i * STRIDE + 3] === kind) matching++;
      return matching;
    },
    add(kind, x, y, now) {
      if (count === MAX_PINGS) dropOldest(1);
      const at = count * STRIDE;
      buffer[at] = x;
      buffer[at + 1] = y;
      buffer[at + 2] = now;
      buffer[at + 3] = kind;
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
      out.kind = buffer[at + 3] === PING_KINDS.eruption ? PING_KINDS.eruption : PING_KINDS.lane;
      return out;
    },
    clear() {
      count = 0;
    },
  };
}

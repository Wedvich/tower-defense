import type { Point } from '../config.ts';

export interface PathSample {
  readonly x: number;
  readonly y: number;
  /** Heading of the segment the sample lies on (see `Facing`). */
  readonly angle: number;
}

/** Sample spacing for `pathTiles`, in tiles. Under 1 so no tile a segment crosses is skipped. */
const TILE_SAMPLE_STEP = 0.25;

export function pathLength(waypoints: readonly Point[]): number {
  let length = 0;
  for (let i = 1; i < waypoints.length; i++) {
    const a = waypoints[i - 1];
    const b = waypoints[i];
    if (a !== undefined && b !== undefined) length += Math.hypot(b.x - a.x, b.y - a.y);
  }
  return length;
}

/**
 * The point `distance` tiles along the path, clamped to its ends. Walking the
 * segments in order means corners are taken exactly, never cut.
 */
export function samplePath(waypoints: readonly Point[], distance: number): PathSample {
  const [first] = waypoints;
  if (first === undefined) throw new Error('samplePath: the path has no waypoints');

  let remaining = Math.max(0, distance);
  let last: PathSample = { x: first.x, y: first.y, angle: 0 };
  for (let i = 1; i < waypoints.length; i++) {
    const a = waypoints[i - 1];
    const b = waypoints[i];
    if (a === undefined || b === undefined) continue;
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    if (length === 0) continue;
    const angle = Math.atan2(b.y - a.y, b.x - a.x);
    if (remaining <= length) {
      const t = remaining / length;
      return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, angle };
    }
    remaining -= length;
    last = { x: b.x, y: b.y, angle };
  }
  return last;
}

/** Integer tile coordinates (tile `(x, y)` spans `[x, x+1) × [y, y+1)`) the path passes through, in walking order, without duplicates. */
export function pathTiles(waypoints: readonly Point[]): Point[] {
  const seen = new Set<string>();
  const tiles: Point[] = [];
  const visit = (px: number, py: number): void => {
    const x = Math.floor(px);
    const y = Math.floor(py);
    const key = `${x},${y}`;
    if (seen.has(key)) return;
    seen.add(key);
    tiles.push({ x, y });
  };

  const [first] = waypoints;
  if (first !== undefined) visit(first.x, first.y);
  for (let i = 1; i < waypoints.length; i++) {
    const a = waypoints[i - 1];
    const b = waypoints[i];
    if (a === undefined || b === undefined) continue;
    const steps = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / TILE_SAMPLE_STEP));
    for (let s = 1; s <= steps; s++) visit(a.x + ((b.x - a.x) * s) / steps, a.y + ((b.y - a.y) * s) / steps);
  }
  return tiles;
}

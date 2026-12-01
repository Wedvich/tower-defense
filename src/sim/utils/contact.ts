import type { Point } from '../config.ts';

/**
 * How far along the segment from `from` to `to` (0 at `from`, 1 at `to`) it first touches the circle of `radius` around
 * `centre`, or null if it never does. Swept, so a segment longer than the circle still touches it. A segment that starts
 * inside the circle touches it at 0.
 */
export function firstContact(from: Point, to: Point, centre: Point, radius: number): number | null {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const fx = from.x - centre.x;
  const fy = from.y - centre.y;
  const c = fx * fx + fy * fy - radius * radius;
  if (c <= 0) return 0;
  const a = dx * dx + dy * dy;
  if (a === 0) return null;
  const b = fx * dx + fy * dy;
  const discriminant = b * b - a * c;
  if (b >= 0 || discriminant < 0) return null;
  const t = (-b - Math.sqrt(discriminant)) / a;
  return t <= 1 ? t : null;
}

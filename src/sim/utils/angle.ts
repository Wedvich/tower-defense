/** Angle helpers in radians. Headings follow docs/ARCHITECTURE.md: 0 faces +x, clockwise seen from above. */

import { atan2 } from './detMath.ts';

const TAU = 2 * Math.PI;

/** Signed shortest turn from `from` to `to`, in [-π, π). */
export function angleDelta(from: number, to: number): number {
  const delta = (to - from) % TAU;
  if (delta < -Math.PI) return delta + TAU;
  if (delta >= Math.PI) return delta - TAU;
  return delta;
}

/** Heading from `from` towards `to`, in (-π, π]. */
export function headingTo(from: { readonly x: number; readonly y: number }, to: { readonly x: number; readonly y: number }): number {
  return atan2(to.y - from.y, to.x - from.x);
}

/**
 * `current` turned towards `desired` by at most `maxStep`, the short way round. Lands exactly on
 * `desired` once within reach, so a tower tracking a slow target stays aligned.
 */
export function turnToward(current: number, desired: number, maxStep: number): number {
  const delta = angleDelta(current, desired);
  if (Math.abs(delta) <= maxStep) return desired;
  return current + Math.sign(delta) * maxStep;
}

/** Interpolates headings the short way round: `t` 0 gives `from`, 1 gives `from` plus the shortest turn to `to`. */
export function lerpAngle(from: number, to: number, t: number): number {
  return from + angleDelta(from, to) * t;
}

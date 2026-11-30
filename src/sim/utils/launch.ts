import {
  BARREL_LENGTH,
  BARREL_PITCH_MAX,
  BARREL_PITCH_MIN,
  BARREL_PIVOT_OFFSET,
  BOLT_ARC_APEX_RATIO,
  HIT_HEIGHT,
  MUZZLE_HEIGHT,
  type Point,
} from '../config.ts';

/**
 * The barrel pitch whose muzzle tip launches the standard arc (bulging BOLT_ARC_APEX_RATIO of its distance above the
 * straight line) onto `aim` at HIT_HEIGHT, for a tower at `tower` facing `aim`. Radians, positive nose up, clamped to
 * the barrel's range. The tip moves as the barrel pitches, so the pitch solves p = atan(slope from the tip at p). Newton's
 * method finds it in 2–4 rounds (to 1e-7) anywhere in range, where plain iteration took 10–30; it runs for every
 * tower every tick, so that matters (#137). `from` seeds it: a barrel tracking its target is already near the answer.
 */
export function launchPitch(tower: Point, aim: Point, from = 0): number {
  const dx = aim.x - tower.x;
  const dy = aim.y - tower.y;
  const range = Math.sqrt(dx * dx + dy * dy);
  let pitch = from;
  for (let i = 0; i < 30; i++) {
    const sin = Math.sin(pitch);
    const cos = Math.cos(pitch);
    const distance = range - BARREL_PIVOT_OFFSET - BARREL_LENGTH * cos;
    if (distance <= 0) return BARREL_PITCH_MIN;
    const rise = HIT_HEIGHT - MUZZLE_HEIGHT - BARREL_LENGTH * sin;
    const slope = rise / distance + 4 * BOLT_ARC_APEX_RATIO;
    // F(p) = p - atan(slope(p)); F'(p) = 1 - slope'(p) / (1 + slope²).
    const slopeDerivative = (-BARREL_LENGTH * (cos * distance + rise * sin)) / (distance * distance);
    const residual = pitch - Math.atan(slope);
    const next = clamp(pitch - residual / (1 - slopeDerivative / (1 + slope * slope)), BARREL_PITCH_MIN, BARREL_PITCH_MAX);
    if (Math.abs(next - pitch) < 1e-7) return next;
    pitch = next;
  }
  return pitch;
}

/** `current` moved towards `desired` by at most `maxStep`, landing exactly on it once within reach. */
export function stepToward(current: number, desired: number, maxStep: number): number {
  const delta = desired - current;
  if (Math.abs(delta) <= maxStep) return desired;
  return current + Math.sign(delta) * maxStep;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

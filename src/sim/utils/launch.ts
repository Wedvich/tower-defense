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
 * the barrel's range. The tip moves as the barrel pitches, so this iterates to the fixed point. Each round shrinks the
 * error by a factor that grows as the target nears the tower: about 0.1 at 3 tiles (10 rounds), 0.2 at 2 (13 rounds),
 * but about 0.6 near 1 tile, where it runs into the 30-round cap (from about 0.94 to 1.1 tiles). The residual there is
 * under 1e-5 rad (< 0.001°), far below anything visible, so the cap is the stopping rule in that band and the 1e-9
 * tolerance everywhere else.
 */
export function launchPitch(tower: Point, aim: Point): number {
  const range = Math.hypot(aim.x - tower.x, aim.y - tower.y);
  let pitch = 0;
  for (let i = 0; i < 30; i++) {
    const distance = range - BARREL_PIVOT_OFFSET - BARREL_LENGTH * Math.cos(pitch);
    if (distance <= 0) return BARREL_PITCH_MIN;
    const height = MUZZLE_HEIGHT + BARREL_LENGTH * Math.sin(pitch);
    const next = clamp(Math.atan((HIT_HEIGHT - height) / distance + 4 * BOLT_ARC_APEX_RATIO), BARREL_PITCH_MIN, BARREL_PITCH_MAX);
    if (Math.abs(next - pitch) < 1e-9) return next;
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

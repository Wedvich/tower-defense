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
import type { ProjectileData } from '../components.ts';
import { atan, cos, hypot, sin, tan } from './detMath.ts';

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
    const sinPitch = sin(pitch);
    const cosPitch = cos(pitch);
    const distance = range - BARREL_PIVOT_OFFSET - BARREL_LENGTH * cosPitch;
    if (distance <= 0) return BARREL_PITCH_MIN;
    const rise = HIT_HEIGHT - MUZZLE_HEIGHT - BARREL_LENGTH * sinPitch;
    const slope = rise / distance + 4 * BOLT_ARC_APEX_RATIO;
    // F(p) = p - atan(slope(p)); F'(p) = 1 - slope'(p) / (1 + slope²).
    const slopeDerivative = (-BARREL_LENGTH * (cosPitch * distance + rise * sinPitch)) / (distance * distance);
    const residual = pitch - atan(slope);
    const next = clamp(pitch - residual / (1 - slopeDerivative / (1 + slope * slope)), BARREL_PITCH_MIN, BARREL_PITCH_MAX);
    if (Math.abs(next - pitch) < 1e-7) return next;
    pitch = next;
  }
  return pitch;
}

/** Where a bolt leaves the barrel: the muzzle tip of a tower at `tower` whose barrel points along `yaw` and `pitch`. */
export function muzzleTip(tower: Point, yaw: number, pitch: number): Point & { readonly height: number } {
  const reach = BARREL_PIVOT_OFFSET + BARREL_LENGTH * cos(pitch);
  return {
    x: tower.x + cos(yaw) * reach,
    y: tower.y + sin(yaw) * reach,
    height: MUZZLE_HEIGHT + BARREL_LENGTH * sin(pitch),
  };
}

/**
 * The bolt's arc: the parabola that leaves `launchHeight` at `launchPitch` and lands at HIT_HEIGHT `distance` tiles
 * away. `arcHeight` and `arcSlope` read it at `progress` (0 at launch, 1 at landing), over a distance above 0. Render
 * draws bolts on it and the sim reports the height of a hit from it, so the two agree.
 */
export function arcHeight(launchHeight: number, launchPitch: number, distance: number, progress: number): number {
  const { rise, bend } = arc(launchHeight, launchPitch, distance);
  return launchHeight + rise * progress + bend * progress * progress;
}

/** Height gained per tile of ground at `progress` along the arc (see `arcHeight`): the tangent of the bolt's pitch. */
export function arcSlope(launchHeight: number, launchPitch: number, distance: number, progress: number): number {
  const { rise, bend } = arc(launchHeight, launchPitch, distance);
  return (rise + 2 * bend * progress) / distance;
}

function arc(launchHeight: number, launchPitch: number, distance: number): { rise: number; bend: number } {
  const rise = tan(launchPitch) * distance;
  return { rise, bend: HIT_HEIGHT - launchHeight - rise };
}

/**
 * How high `projectile` flies at `at`, a point on its line, as render draws it: on the arc from its muzzle tip, with
 * progress measured from its launch point, where the sim spawned it.
 */
export function boltHeight(projectile: ProjectileData, at: Point): number {
  const { launchX, launchY, landX, landY, launchAngle, launchPitch } = projectile;
  const total = hypot(landX - launchX, landY - launchY);
  const tip = muzzleTip({ x: launchX, y: launchY }, launchAngle, launchPitch);
  const distance = hypot(landX - tip.x, landY - tip.y);
  if (total <= 0 || distance <= 0) return HIT_HEIGHT;
  const progress = Math.min(1, Math.max(0, hypot(at.x - launchX, at.y - launchY) / total));
  return arcHeight(tip.height, launchPitch, distance, progress);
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

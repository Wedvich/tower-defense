import type { Point } from '../sim/index.ts';
import { HIT_HEIGHT } from './effects/hit.ts';
import { BARREL_LENGTH, BARREL_PIVOT_OFFSET, MUZZLE_HEIGHT } from './models/tower.ts';

/** How far a bolt's arc bulges above the straight muzzle-to-head line, as a fraction of its horizontal flight distance. */
export const BOLT_ARC_APEX_RATIO = 0.12;

/** Barrel pitch range, in radians: the range the `tower.basic` barrel clears its housing in (models/tower.ts). */
export const BARREL_PITCH_MIN = (-10 * Math.PI) / 180;
export const BARREL_PITCH_MAX = (30 * Math.PI) / 180;

/**
 * How fast a barrel pitches towards its launch angle, in radians per second of game time (240°/s). Typical retargets
 * change the angle by a few degrees, so the barrel settles within the ticks the tower spends turning.
 */
export const BARREL_PITCH_RATE = (240 * Math.PI) / 180;

/** A point above the ground with a direction: where and how a bolt leaves the muzzle, or where it is in flight. */
export interface Pose {
  readonly x: number;
  readonly y: number;
  readonly height: number;
  /** Sim heading (0 = +x, clockwise seen from above). */
  readonly yaw: number;
  /** Radians, positive nose up. */
  readonly pitch: number;
}

/** The muzzle tip of a tower at `tower` whose barrel points along `yaw` and `pitch`. */
export function muzzleTip(tower: Point, yaw: number, pitch: number): Pose {
  const reach = BARREL_PIVOT_OFFSET + BARREL_LENGTH * Math.cos(pitch);
  return {
    x: tower.x + Math.cos(yaw) * reach,
    y: tower.y + Math.sin(yaw) * reach,
    height: MUZZLE_HEIGHT + BARREL_LENGTH * Math.sin(pitch),
    yaw,
    pitch,
  };
}

/**
 * The barrel pitch whose muzzle tip launches the standard arc (bulging BOLT_ARC_APEX_RATIO of its distance above the
 * straight line) onto `aim` at HIT_HEIGHT, for a tower at `tower` facing `aim`. The tip moves as the barrel pitches, so
 * this iterates to the fixed point. Each round shrinks the error by a factor that grows as the target nears the tower:
 * about 0.1 at 3 tiles (10 rounds), 0.2 at 2 (13 rounds), but about 0.6 near 1 tile, where it runs into the 30-round cap
 * (from about 0.94 to 1.1 tiles). The residual there is under 1e-5 rad (< 0.001°), far below anything visible, so the
 * cap is the stopping rule in that band and the 1e-9 tolerance everywhere else.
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

/** `current` moved towards `desired` by at most BARREL_PITCH_RATE over `seconds` of game time. */
export function easePitch(current: number, desired: number, seconds: number): number {
  const step = BARREL_PITCH_RATE * Math.max(0, seconds);
  return current + clamp(desired - current, -step, step);
}

/**
 * Where a bolt launched with `launch` is `progress` (0 at the muzzle, 1 at the target) of the way to `aim`, landing at
 * HIT_HEIGHT. Seen from above it follows a quadratic Bézier that leaves along the launch yaw and bends onto `aim`, so a
 * bolt fired a few degrees off its target still leaves straight out of the barrel. Its height is the parabola that leaves
 * at the launch pitch and lands at HIT_HEIGHT; at the barrel's launch angle that's the standard arc.
 */
export function boltPose(launch: Pose, aim: Point, progress: number): Pose {
  const p = clamp(progress, 0, 1);
  const distance = Math.hypot(aim.x - launch.x, aim.y - launch.y);
  if (distance <= 0) return { x: aim.x, y: aim.y, height: HIT_HEIGHT, yaw: launch.yaw, pitch: 0 };

  // Control point half the distance out along the launch yaw: the curve starts along it at speed `distance`.
  const cx = launch.x + (Math.cos(launch.yaw) * distance) / 2;
  const cy = launch.y + (Math.sin(launch.yaw) * distance) / 2;
  const q = 1 - p;
  const x = q * q * launch.x + 2 * p * q * cx + p * p * aim.x;
  const y = q * q * launch.y + 2 * p * q * cy + p * p * aim.y;
  const dx = 2 * q * (cx - launch.x) + 2 * p * (aim.x - cx);
  const dy = 2 * q * (cy - launch.y) + 2 * p * (aim.y - cy);

  const rise = Math.tan(launch.pitch) * distance;
  const bend = HIT_HEIGHT - launch.height - rise;
  const height = launch.height + rise * p + bend * p * p;
  const ground = Math.hypot(dx, dy);
  const pitch = ground > 0 ? Math.atan((rise + 2 * bend * p) / ground) : launch.pitch;
  return { x, y, height, yaw: ground > 0 ? Math.atan2(dy, dx) : launch.yaw, pitch };
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

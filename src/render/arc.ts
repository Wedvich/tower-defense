import { BARREL_LENGTH, BARREL_PIVOT_OFFSET, HIT_HEIGHT, MUZZLE_HEIGHT, type Point } from '../sim/index.ts';

// The launch pitch is the sim's: it gates firing (#166). Re-exported so effects keep one import for the arc maths.
export { launchPitch } from '../sim/index.ts';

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
 * Where a bolt launched with `launch` is `progress` (0 at the muzzle, 1 at the landing point) of the way to `aim`,
 * landing at HIT_HEIGHT. Seen from above it flies the straight line from the muzzle to `aim`, as the sim's shot does;
 * the tower faces that line within TOWER_AIM_TOLERANCE, so it still leaves out of the barrel. Its height is the parabola
 * that leaves at the launch pitch and lands at HIT_HEIGHT; at the barrel's launch angle that's the standard arc.
 */
export function boltPose(launch: Pose, aim: Point, progress: number): Pose {
  const p = clamp(progress, 0, 1);
  const dx = aim.x - launch.x;
  const dy = aim.y - launch.y;
  const distance = Math.hypot(dx, dy);
  if (distance <= 0) return { x: aim.x, y: aim.y, height: HIT_HEIGHT, yaw: launch.yaw, pitch: 0 };

  const rise = Math.tan(launch.pitch) * distance;
  const bend = HIT_HEIGHT - launch.height - rise;
  const height = launch.height + rise * p + bend * p * p;
  const pitch = Math.atan((rise + 2 * bend * p) / distance);
  return { x: launch.x + dx * p, y: launch.y + dy * p, height, yaw: Math.atan2(dy, dx), pitch };
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

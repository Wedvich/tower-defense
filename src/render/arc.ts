import { HIT_HEIGHT } from './effects/hit.ts';
import { MUZZLE_HEIGHT } from './models/tower.ts';

/** How far a bolt's arc bulges above the straight muzzle-to-head line, as a fraction of its horizontal flight distance. */
export const BOLT_ARC_APEX_RATIO = 0.12;

/**
 * Height of a bolt `progress` (0 at the muzzle, 1 at the target) along a flight of `distance` tiles:
 * a straight line from MUZZLE_HEIGHT down to HIT_HEIGHT plus a parabola peaking mid-flight.
 */
export function boltHeight(progress: number, distance: number): number {
  const p = clamp01(progress);
  return MUZZLE_HEIGHT + (HIT_HEIGHT - MUZZLE_HEIGHT) * p + 4 * BOLT_ARC_APEX_RATIO * distance * p * (1 - p);
}

/** Pitch in radians (positive is nose up) of the arc `boltHeight` describes, at the same point. */
export function boltPitch(progress: number, distance: number): number {
  if (distance <= 0) return 0;
  const p = clamp01(progress);
  return Math.atan((HIT_HEIGHT - MUZZLE_HEIGHT) / distance + 4 * BOLT_ARC_APEX_RATIO * (1 - 2 * p));
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

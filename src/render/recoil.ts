import { TICK_RATE } from '../sim/index.ts';

/** Tiles the barrel kicks back along its own axis on a shot: about a quarter of `BARREL_LENGTH`. */
export const RECOIL_DISTANCE = 0.08;

/** Game ticks the barrel takes to ease back to rest after a shot (0.2 s), well inside the fire interval. */
export const RECOIL_TICKS = Math.round(0.2 * TICK_RATE);

/**
 * How far back the barrel is drawn `elapsedTicks` of game time after a shot: the full kick at the shot, easing out to
 * rest at `RECOIL_TICKS`, so the kick reads as instant and the return slows into place. 0 outside the recoil.
 */
export function recoilOffset(elapsedTicks: number): number {
  if (elapsedTicks < 0 || elapsedTicks >= RECOIL_TICKS) return 0;
  const remaining = 1 - elapsedTicks / RECOIL_TICKS;
  return RECOIL_DISTANCE * remaining * remaining;
}

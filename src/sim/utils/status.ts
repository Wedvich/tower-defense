import type { TimedEffect } from '../components.ts';

/**
 * Starts or refreshes a status slot: `untilTick` and `strength` each become the larger of the old and the new, so a
 * re-hit never stacks and two refreshes of one slot in one tick leave it the same in either order. The only way a
 * status starts or refreshes (see `docs/architecture/sim.md`, "Status effects").
 */
export function applyStatus(slot: TimedEffect, untilTick: number, strength: number): void {
  slot.untilTick = Math.max(slot.untilTick, untilTick);
  slot.strength = Math.max(slot.strength, strength);
}

/** The one test for an active status: active while `tick < untilTick`. */
export function isActive(slot: Readonly<TimedEffect>, tick: number): boolean {
  return tick < slot.untilTick;
}

/** Ends a status at `tick`, for the `StatusEffects` system when its cause is gone. */
export function endStatus(slot: TimedEffect, tick: number): void {
  slot.untilTick = Math.min(slot.untilTick, tick);
}

/** A slot that has never been active: what every enemy spawns with. */
export function inactiveStatus(): TimedEffect {
  return { untilTick: 0, strength: 0 };
}

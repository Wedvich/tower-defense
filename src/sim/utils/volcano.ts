import { ERUPTION_FIRST_THRESHOLD, ERUPTION_THRESHOLD_GROWTH, type Point } from '../config.ts';
import type { World, WorldReader } from '../ecs/world.ts';
import { Time, Volcano } from '../singletons.ts';
import { emitEvent } from './events.ts';

/**
 * Fill needed for the next eruption after `eruptions` of them: 20, 25, 31, 39, 49, 61, 76, 95, …
 * A multiply loop rounded once, never `**` or `Math.pow`: IEEE multiplication is correctly rounded in every engine,
 * `pow` isn't guaranteed to be, and the threshold decides the tick of an eruption.
 */
export function eruptionThreshold(eruptions: number): number {
  let threshold = ERUPTION_FIRST_THRESHOLD;
  for (let i = 0; i < eruptions; i++) threshold *= ERUPTION_THRESHOLD_GROWTH;
  return Math.round(threshold);
}

/** The crater's centre, or null on a map without one. No map has a crater until map-level craters land (B1 of #439). */
export function craterCentre(_world: WorldReader): Point | null {
  return null;
}

/**
 * Adds `amount` to the volcano's meter. Each time it reaches the threshold, erupts: subtracts the threshold (the excess
 * carries over), counts the eruption and emits `volcanoErupted` at the crater's centre, or at `at` without a crater.
 * The seam for eruption penalties: they go here, so nothing outside this file changes.
 */
export function fillVolcano(world: World, amount: number, at: Point): void {
  const volcano = world.singleton(Volcano);
  volcano.fill += amount;
  const { x, y } = craterCentre(world) ?? at;
  for (let threshold = eruptionThreshold(volcano.eruptions); volcano.fill >= threshold; threshold = eruptionThreshold(volcano.eruptions)) {
    volcano.fill -= threshold;
    volcano.eruptions += 1;
    emitEvent(world, { type: 'volcanoErupted', eruption: volcano.eruptions, threshold, x, y, tick: world.singleton(Time).tick });
  }
}

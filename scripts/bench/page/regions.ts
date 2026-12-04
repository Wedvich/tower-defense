/**
 * Unlocking for `bigmap`'s worst case (#439 §9). A `--base` older than regions (#455) has no `Regions`, so `run.mjs`
 * builds that side with `no-regions.ts` in this file's place: same export, a no-op.
 */
import type { World } from '../../../src/sim/index.ts';
import { Regions } from '../../../src/sim/singletons.ts';

/** Unlocks every region: a new game fogs all but the start (#455), and fog keeps towers from building or shooting. */
export function unlockEveryRegion(world: World): void {
  world.singleton(Regions).unlocked.fill(true);
}

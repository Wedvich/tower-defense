/**
 * Every lane live, for `bigmap`'s worst case (#439 §9, #454). A `--base` older than the lane schedule (#450) has no
 * `laneOpenWave`, so `run.mjs` builds that side with `no-lane-schedule.ts` in this file's place: same export, a no-op.
 */
import type { World } from '../../../src/sim/index.ts';
import { GameMap, Spawner } from '../../../src/sim/singletons.ts';
import { laneOpenWave } from '../../../src/sim/utils/lane.ts';

/** Starts the spawner at the wave the last lane opens in, so every lane is live. */
export function makeEveryLaneLive(world: World): void {
  world.singleton(Spawner).wave = laneOpenWave(world.singleton(GameMap).lanes.length - 1);
}

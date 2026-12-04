/**
 * `lane-schedule.ts` for a `--base` older than the lane schedule (#450): `run.mjs` copies this over it when the base's
 * `src/sim/utils/lane.ts` has no `laneOpenWave`. Its lanes go live by region, so the scene walks the ones that base
 * has live. Imports only types from `src/`, which the build erases, so it builds against any base.
 */
import type { World } from '../../../src/sim/index.ts';

export function makeEveryLaneLive(_world: World): void {}

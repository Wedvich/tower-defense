/**
 * `regions.ts` for a `--base` older than regions (#455): `run.mjs` copies this over it when the base's
 * `src/sim/singletons.ts` has no `Regions`. Every region's build space is usable there already. Imports only types
 * from `src/`, which the build erases, so it builds against any base.
 */
import type { World } from '../../../src/sim/index.ts';

export function unlockEveryRegion(_world: World): void {}

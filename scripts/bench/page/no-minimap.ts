/**
 * `minimap.ts` for a `--base` older than the minimap (#418): `run.mjs` copies this over it when the base's
 * `src/ui/index.ts` has no `createMinimap`. Its minimap phase then times an empty call, so the comparison shows what
 * the minimap adds. Imports only types from `src/`, which the build erases, so it builds against any base.
 */
import type { Minimap, MinimapOptions } from '../../../src/ui/index.ts';

/** The part of the minimap the bench drives. */
export type BenchMinimap = Pick<Minimap, 'update'>;

export const HAS_MINIMAP = false;

export function mountMinimap(_root: HTMLElement, _options: Omit<MinimapOptions, 'pitch'>): BenchMinimap {
  return { update: () => {} };
}

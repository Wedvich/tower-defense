/**
 * The minimap as `src/main.ts` mounts it (#421). A `--base` older than the minimap (#418) has no `createMinimap`, so
 * `run.mjs` builds that side with `no-minimap.ts` in this file's place: same exports, a no-op update.
 */
import { CAMERA_PITCH } from '../../../src/render/camera.ts';
import { createMinimap, type MinimapOptions } from '../../../src/ui/index.ts';
import type { BenchMinimap } from './no-minimap.ts';

/** False in `no-minimap.ts`; `info()` records it, so a result file says whether its minimap phase ran a minimap. */
export const HAS_MINIMAP = true;

export function mountMinimap(root: HTMLElement, options: Omit<MinimapOptions, 'pitch'>): BenchMinimap {
  return createMinimap(root, { ...options, pitch: CAMERA_PITCH });
}

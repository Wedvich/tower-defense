import type { UnlockId } from '../config.ts';
import type { WorldReader } from '../ecs/world.ts';
import { Unlocks } from '../singletons.ts';

/** Whether the player has `id`: the only gate on a tier (`TowerTier.requires`). What grants it isn't this file's concern. */
export function hasUnlock(world: WorldReader, id: UnlockId): boolean {
  return world.singleton(Unlocks).granted.includes(id);
}

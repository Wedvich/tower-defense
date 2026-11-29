import type { World } from './ecs/world.ts';
import { Spawner, Time } from './singletons.ts';

/** Adds the starting content of a new game to an empty world: enemies spawn from the next gameplay tick on. */
export function setupGame(world: World): void {
  world.singleton(Spawner).nextSpawnTick = world.singleton(Time).tick + 1;
}

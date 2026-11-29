import { spawnDemo } from './demo.ts';
import type { World } from './ecs/world.ts';

/** Adds the starting content of a new game to an empty world. */
export function setupGame(world: World): void {
  spawnDemo(world);
}

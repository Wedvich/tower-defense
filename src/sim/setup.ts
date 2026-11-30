import { Selectable } from './components.ts';
import { TOWER_TILE } from './config.ts';
import type { World } from './ecs/world.ts';
import { Spawner, Time } from './singletons.ts';
import { addTowerComponents } from './utils/tower.ts';

/** Adds the starting content of a new game to an empty world: one tower, and enemies spawning from the next gameplay tick on. */
export function setupGame(world: World): void {
  world.singleton(Spawner).nextSpawnTick = world.singleton(Time).tick + 1;
  const tower = world.create();
  addTowerComponents((def, data) => world.add(tower, def, data), TOWER_TILE);
  world.add(tower, Selectable, {});
}

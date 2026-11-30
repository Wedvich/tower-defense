import { Selectable } from './components.ts';
import { TOWER_POSITION } from './config.ts';
import type { World } from './ecs/world.ts';
import { Spawner, Time } from './singletons.ts';
import { tileOf } from './utils/placement.ts';
import { addTowerComponents } from './utils/tower.ts';

/** Adds the starting content of a new game to an empty world: one tower, and enemies spawning from the next gameplay tick on. */
export function setupGame(world: World): void {
  world.singleton(Spawner).nextSpawnTick = world.singleton(Time).tick + 1;
  const tower = world.create();
  addTowerComponents((def, data) => world.add(tower, def, data), tileOf(TOWER_POSITION));
  world.add(tower, Selectable, {});
}

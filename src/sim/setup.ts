import { Selectable, Starter } from './components.ts';
import { START_TOWER_TILE } from './config.ts';
import type { World } from './ecs/world.ts';
import { GameMap, Spawner, Time } from './singletons.ts';
import { addDepositComponents } from './utils/mine.ts';
import { addTowerComponents } from './utils/tower.ts';

/**
 * Adds the starting content of a new game to an empty world: one tower in the start region, every region's deposits,
 * and enemies spawning from the next gameplay tick on. Deposits go in region-index order, so entity ids are stable.
 */
export function setupGame(world: World): void {
  world.singleton(Spawner).nextSpawnTick = world.singleton(Time).tick + 1;
  const map = world.singleton(GameMap);
  const start = map.regions[map.start];
  if (start === undefined) throw new Error('setupGame: the map has no start region');
  const tower = world.create();
  addTowerComponents((def, data) => world.add(tower, def, data), { x: start.x + START_TOWER_TILE.x, y: start.y + START_TOWER_TILE.y });
  world.add(tower, Selectable, {});
  world.add(tower, Starter, {});
  for (const { resource, tile } of map.deposits) {
    const deposit = world.create();
    addDepositComponents((def, data) => world.add(deposit, def, data), resource, tile);
  }
}

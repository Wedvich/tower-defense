import { Deposit, Position, Renderable, Selectable } from './components.ts';
import { DEPOSITS, RESOURCE_TYPES, TOWER_TILE } from './config.ts';
import type { World } from './ecs/world.ts';
import { Spawner, Time } from './singletons.ts';
import { addTowerComponents } from './utils/tower.ts';

/**
 * Adds the starting content of a new game to an empty world: one tower, the map's deposits, and enemies spawning from
 * the next gameplay tick on.
 */
export function setupGame(world: World): void {
  world.singleton(Spawner).nextSpawnTick = world.singleton(Time).tick + 1;
  const tower = world.create();
  addTowerComponents((def, data) => world.add(tower, def, data), TOWER_TILE);
  world.add(tower, Selectable, {});
  for (const { resource, tile } of DEPOSITS) {
    const deposit = world.create();
    world.add(deposit, Position, { x: tile.x + 0.5, y: tile.y + 0.5 });
    world.add(deposit, Deposit, { resource });
    world.add(deposit, Renderable, { assetId: RESOURCE_TYPES[resource].depositAssetId });
  }
}

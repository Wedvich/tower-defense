import { Facing, Position, Renderable, Tower } from './components.ts';
import { TOWER_DAMAGE, TOWER_FIRE_INTERVAL_TICKS, TOWER_POSITION, TOWER_RANGE } from './config.ts';
import type { World } from './ecs/world.ts';
import { Spawner, Time } from './singletons.ts';

/** Adds the starting content of a new game to an empty world: one tower, and enemies spawning from the next gameplay tick on. */
export function setupGame(world: World): void {
  world.singleton(Spawner).nextSpawnTick = world.singleton(Time).tick + 1;
  const tower = world.create();
  world.add(tower, Tower, {
    range: TOWER_RANGE,
    damage: TOWER_DAMAGE,
    fireIntervalTicks: TOWER_FIRE_INTERVAL_TICKS,
    nextFireTick: 0,
    target: null,
  });
  world.add(tower, Position, { x: TOWER_POSITION.x, y: TOWER_POSITION.y });
  world.add(tower, Facing, { angle: 0 });
  world.add(tower, Renderable, { assetId: 'tower.basic' });
}

import { Enemy, Facing, Health, PathProgress, Position, PreviousFacing, PreviousPosition, Renderable, Speed } from '../components.ts';
import { ENEMY_HEALTH, ENEMY_SPEED, SPAWN_INTERVAL_TICKS } from '../config.ts';
import { defineSystem } from '../ecs/world.ts';
import { Path, Spawner, Time } from '../singletons.ts';
import { samplePath } from '../utils/path.ts';

/** Spawns an enemy at the start of the path whenever `Spawner.nextSpawnTick` comes due. */
export const Spawn = defineSystem('Spawn', (world) => {
  const spawner = world.singleton(Spawner);
  const { tick } = world.singleton(Time);
  if (spawner.nextSpawnTick === null || tick < spawner.nextSpawnTick) return;

  spawner.nextSpawnTick = tick + SPAWN_INTERVAL_TICKS;
  const start = samplePath(world.singleton(Path).waypoints, 0);
  world.deferred.spawn((_entity, add) => {
    add(Enemy, {});
    add(Position, { x: start.x, y: start.y });
    add(PreviousPosition, { x: start.x, y: start.y });
    add(Facing, { angle: start.angle });
    add(PreviousFacing, { angle: start.angle });
    add(Health, { current: ENEMY_HEALTH, max: ENEMY_HEALTH });
    add(PathProgress, { distance: 0 });
    add(Speed, { tilesPerSecond: ENEMY_SPEED });
    add(Renderable, { assetId: 'enemy.grunt' });
  });
});

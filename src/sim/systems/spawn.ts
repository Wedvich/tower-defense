import { Enemy, Facing, Health, LeakCost, PathProgress, Position, PreviousFacing, PreviousPosition, Renderable, Speed } from '../components.ts';
import { BRUTE_SPAWN_EVERY, ENEMY_TYPES, SPAWN_INTERVAL_TICKS, type EnemyTypeName } from '../config.ts';
import { defineSystem } from '../ecs/world.ts';
import { Path, Spawner, Time } from '../singletons.ts';
import { samplePath } from '../utils/path.ts';

/** The type of the `n`th enemy a game spawns, counting from 1: every `BRUTE_SPAWN_EVERY`th is a brute. */
export function spawnType(n: number): EnemyTypeName {
  return n % BRUTE_SPAWN_EVERY === 0 ? 'brute' : 'grunt';
}

/** Spawns an enemy at the start of the path whenever `Spawner.nextSpawnTick` comes due, with its type's stats. */
export const Spawn = defineSystem('Spawn', (world) => {
  const spawner = world.singleton(Spawner);
  const { tick } = world.singleton(Time);
  if (spawner.nextSpawnTick === null || tick < spawner.nextSpawnTick) return;

  spawner.nextSpawnTick = tick + SPAWN_INTERVAL_TICKS;
  spawner.spawned += 1;
  const type = ENEMY_TYPES[spawnType(spawner.spawned)];
  const start = samplePath(world.singleton(Path), 0);
  world.deferred.spawn((_entity, add) => {
    add(Enemy, {});
    add(Position, { x: start.x, y: start.y });
    add(PreviousPosition, { x: start.x, y: start.y });
    add(Facing, { angle: start.angle });
    add(PreviousFacing, { angle: start.angle });
    add(Health, { current: type.health, max: type.health });
    add(PathProgress, { distance: 0 });
    add(Speed, { tilesPerSecond: type.tilesPerSecond });
    add(LeakCost, { lives: type.livesPerLeak });
    add(Renderable, { assetId: type.assetId });
  });
});

import { BRUTE_SPAWN_EVERY, ENEMY_TYPES, SPAWN_INTERVAL_TICKS, type EnemyTypeName } from '../config.ts';
import { defineSystem } from '../ecs/world.ts';
import { Path, Spawner, Time } from '../singletons.ts';
import { addEnemyComponents } from '../utils/enemy.ts';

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
  const path = world.singleton(Path);
  world.deferred.spawn((_entity, add) => addEnemyComponents(add, path, type, 0));
});

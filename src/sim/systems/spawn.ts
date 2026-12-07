import { BRUTE_BAG_SIZE, BRUTES_PER_BAG, ENEMY_TYPES, SPAWN_INTERVAL_TICKS, type EnemyTypeName } from '../config.ts';
import { defineSystem } from '../ecs/world.ts';
import { GameMap, Rng, Spawner, Time } from '../singletons.ts';
import { addEnemyComponents } from '../utils/enemy.ts';
import { emitEvent } from '../utils/events.ts';
import { laneSample, liveLaneCount, spawnLane } from '../utils/lane.ts';
import { createRngState, nextInt, nextUint32, type RngState } from '../utils/random.ts';
import { awaitingClear, breakEndTick, enemiesOnField, waveHealth, waveSize } from '../utils/wave.ts';

/**
 * An RNG for one bag, derived from the game's seed and the bag's index alone. Deriving it, rather than drawing from the
 * world's `Rng` stream, keeps `spawnType` a pure function: no bag state to store, any spawn's type can be asked for in
 * any order, and spawning never shifts other draws from `Rng`.
 */
function bagRng(seed: number, bag: number): RngState {
  const mixer = createRngState((seed ^ Math.imul(bag + 1, 0x9e3779b9)) >>> 0);
  return createRngState(nextUint32(mixer));
}

/**
 * The type of the `n`th enemy (counting from 1) of a game seeded `seed`. Spawns come in bags of `BRUTE_BAG_SIZE`, each
 * holding exactly `BRUTES_PER_BAG` brutes at seeded positions; the rest are grunts. The same seed gives the same sequence.
 */
export function spawnType(seed: number, n: number): EnemyTypeName {
  const bag = Math.floor((n - 1) / BRUTE_BAG_SIZE);
  const slot = (n - 1) % BRUTE_BAG_SIZE;
  const rng = bagRng(seed, bag);
  // Partial Fisher–Yates: the first BRUTES_PER_BAG entries of a shuffled bag are its brute slots.
  const slots = Array.from({ length: BRUTE_BAG_SIZE }, (_, i) => i);
  const brutes = Math.min(BRUTES_PER_BAG, BRUTE_BAG_SIZE);
  for (let i = 0; i < brutes; i++) {
    const j = nextInt(rng, i, BRUTE_BAG_SIZE);
    const picked = slots[j] ?? j;
    slots[j] = slots[i] ?? i;
    slots[i] = picked;
    if (picked === slot) return 'brute';
  }
  return 'grunt';
}

/**
 * Spawns an enemy at the start of a live lane, the live lanes in turn (`spawnLane`), whenever `Spawner.nextSpawnTick` comes due, with its type's stats and its
 * wave's health and armour. A spawn due in a break starts the next wave first and emits `waveStarted`. After a wave's last spawn
 * nothing is due until the field is clear: then the break starts, and the next wave is due `WAVE_BREAK_TICKS` after the
 * tick the last enemy died or leaked. A wave that starts with more live lanes than the last emits `laneOpened` for each
 * new one, before its first spawn.
 */
export const Spawn = defineSystem('Spawn', (world) => {
  const spawner = world.singleton(Spawner);
  const { tick } = world.singleton(Time);
  // Death and Leak run after Spawn and destroy deferred, so the field is seen clear the tick after it cleared.
  if (awaitingClear(spawner) && enemiesOnField(world) === 0) spawner.nextSpawnTick = breakEndTick(tick - 1);
  if (spawner.nextSpawnTick === null || tick < spawner.nextSpawnTick) return;

  if (spawner.leftInWave === 0) {
    spawner.wave += 1;
    spawner.leftInWave = waveSize(spawner.wave);
    emitEvent(world, { type: 'waveStarted', wave: spawner.wave, size: spawner.leftInWave, tick });
    const lanes = world.singleton(GameMap).lanes.length;
    for (let lane = liveLaneCount(lanes, spawner.wave - 1); lane < liveLaneCount(lanes, spawner.wave); lane++) {
      const { x, y } = laneSample(world, lane, 0);
      emitEvent(world, { type: 'laneOpened', lane, x, y, tick });
    }
  }
  spawner.leftInWave -= 1;
  spawner.nextSpawnTick = spawner.leftInWave > 0 ? tick + SPAWN_INTERVAL_TICKS : null;
  // Counted across waves, so the brute bag and the lane turn carry on from one wave into the next.
  spawner.spawned += 1;
  const row = ENEMY_TYPES[spawnType(world.singleton(Rng).seed, spawner.spawned)];
  const type = { ...row, health: waveHealth(row.health, spawner.wave), armour: waveHealth(row.armour, spawner.wave) };
  const lane = spawnLane(world, spawner.spawned);
  world.deferred.spawn((_entity, add) => addEnemyComponents(add, world, lane, type, 0));
});

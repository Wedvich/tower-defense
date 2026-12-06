import { WAVE_BREAK_TICKS, WAVE_FIRST_SIZE, WAVE_HEALTH_STEP, WAVE_SIZE_STEP } from '../config.ts';
import { Enemy } from '../components.ts';
import type { WorldReader } from '../ecs/world.ts';
import type { SpawnerData } from '../singletons.ts';

/** Enemies in wave `wave`, counting from 1. */
export function waveSize(wave: number): number {
  return WAVE_FIRST_SIZE + (wave - 1) * WAVE_SIZE_STEP;
}

/** Health an enemy with `base` health spawns with in wave `wave`, rounded to a whole number. */
export function waveHealth(base: number, wave: number): number {
  return Math.round(base * (1 + WAVE_HEALTH_STEP * (wave - 1)));
}

/** Enemies on the field, alive or not yet destroyed. */
export function enemiesOnField(world: WorldReader): number {
  let count = 0;
  for (const _row of world.query(Enemy)) count += 1;
  return count;
}

/** The current wave has spawned all its enemies, and the break hasn't started: some are still on the field. */
export function awaitingClear(spawner: Readonly<SpawnerData>): boolean {
  return spawner.nextSpawnTick === null && spawner.wave > 0 && spawner.leftInWave === 0;
}

/** In a break: the last wave has spawned all its enemies, the field has cleared, and the next wave hasn't started. */
export function inBreak(spawner: Readonly<SpawnerData>): boolean {
  return spawner.nextSpawnTick !== null && spawner.wave > 0 && spawner.leftInWave === 0;
}

/**
 * The tick the next wave is due if the field was found clear at the end of tick `clearTick` while `awaitingClear`: a
 * full break from there. `Spawn` stores it; the HUD reads it the step the field clears, before `Spawn` has run again.
 */
export function breakEndTick(clearTick: number): number {
  return clearTick + WAVE_BREAK_TICKS;
}

/**
 * Whether `callWave` at `tick` would bring the next wave forward: from the current wave's last spawn on, while enemies
 * are still on the field or in the break, but not once the next wave is already due on the next tick (an earlier
 * `callWave`, or the break's last tick).
 */
export function canCallWave(spawner: Readonly<SpawnerData>, tick: number): boolean {
  if (awaitingClear(spawner)) return true;
  return inBreak(spawner) && spawner.nextSpawnTick !== null && spawner.nextSpawnTick > tick + 1;
}

/** Starts the next wave on the next tick if `canCallWave`; otherwise does nothing. */
export function callWave(spawner: SpawnerData, tick: number): void {
  if (canCallWave(spawner, tick)) spawner.nextSpawnTick = tick + 1;
}

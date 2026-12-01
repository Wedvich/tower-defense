import { WAVE_FIRST_SIZE, WAVE_HEALTH_STEP, WAVE_SIZE_STEP } from '../config.ts';
import type { SpawnerData } from '../singletons.ts';

/** Enemies in wave `wave`, counting from 1. */
export function waveSize(wave: number): number {
  return WAVE_FIRST_SIZE + (wave - 1) * WAVE_SIZE_STEP;
}

/** Health an enemy with `base` health spawns with in wave `wave`, rounded to a whole number. */
export function waveHealth(base: number, wave: number): number {
  return Math.round(base * (1 + WAVE_HEALTH_STEP * (wave - 1)));
}

/** In a break: the spawner runs, the last wave has spawned all its enemies, and the next one hasn't started. */
export function inBreak(spawner: Readonly<SpawnerData>): boolean {
  return spawner.nextSpawnTick !== null && spawner.wave > 0 && spawner.leftInWave === 0;
}

/**
 * Whether `callWave` at `tick` would bring the next wave forward: only in a break, and not once the next wave is already
 * due on the next tick (an earlier `callWave`, or the break's last tick).
 */
export function canCallWave(spawner: Readonly<SpawnerData>, tick: number): boolean {
  return inBreak(spawner) && spawner.nextSpawnTick !== null && spawner.nextSpawnTick > tick + 1;
}

/** Starts the next wave on the next tick if `canCallWave`; otherwise does nothing. */
export function callWave(spawner: SpawnerData, tick: number): void {
  if (canCallWave(spawner, tick)) spawner.nextSpawnTick = tick + 1;
}

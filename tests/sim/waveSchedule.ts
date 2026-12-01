import {
  SPAWN_INTERVAL_TICKS,
  WAVE_BREAK_TICKS,
  WAVE_FIRST_SIZE,
  WAVE_HEALTH_STEP,
  WAVE_SIZE_STEP,
} from '../../src/sim/config.ts';

// The wave schedule from #274, written out from config rather than from the sim's own `utils/wave.ts`, so scenarios
// don't check the sim's helpers against themselves.

/** One spawn of an uncalled game: its number counting from 1, its tick and its wave. */
export interface ScheduledSpawn {
  readonly n: number;
  readonly tick: number;
  readonly wave: number;
}

/** Enemies in wave `wave`, counting from 1. */
export function waveSizeOf(wave: number): number {
  return WAVE_FIRST_SIZE + (wave - 1) * WAVE_SIZE_STEP;
}

/** Health an enemy with `base` health spawns with in wave `wave`. */
export function rampedHealth(base: number, wave: number): number {
  return Math.round(base * (1 + WAVE_HEALTH_STEP * (wave - 1)));
}

/**
 * Every spawn up to and including `lastTick` of a game where nobody calls a wave: wave 1 from tick 1, spawns
 * `SPAWN_INTERVAL_TICKS` apart within a wave, and `WAVE_BREAK_TICKS` from a wave's last spawn to the next wave's first.
 */
export function spawnSchedule(lastTick: number): ScheduledSpawn[] {
  const spawns: ScheduledSpawn[] = [];
  let tick = 1;
  for (let wave = 1; tick <= lastTick; wave++) {
    for (let i = 0; i < waveSizeOf(wave) && tick <= lastTick; i++) {
      spawns.push({ n: spawns.length + 1, tick, wave });
      tick += i < waveSizeOf(wave) - 1 ? SPAWN_INTERVAL_TICKS : WAVE_BREAK_TICKS;
    }
  }
  return spawns;
}

/** The first `count` spawns of an uncalled game. */
export function firstSpawns(count: number): ScheduledSpawn[] {
  // Every spawn is at most a break after the one before, so this window always holds `count` of them.
  return spawnSchedule(1 + count * WAVE_BREAK_TICKS).slice(0, count);
}

/** How many of `spawns` happened by the end of `tick`. */
export function spawnedBy(spawns: readonly ScheduledSpawn[], tick: number): number {
  let count = 0;
  for (const spawn of spawns) {
    if (spawn.tick > tick) break;
    count += 1;
  }
  return count;
}

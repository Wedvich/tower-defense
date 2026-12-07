import {
  SPAWN_INTERVAL_TICKS,
  WAVE_BREAK_TICKS,
  WAVE_FIRST_SIZE,
  WAVE_HEALTH_STEP,
  WAVE_SIZE_STEP,
} from '../../src/sim/config.ts';

// The wave schedule from #274 and #568, written out from config rather than from the sim's own `utils/wave.ts`, so
// scenarios don't check the sim's helpers against themselves.

/** One spawn of an uncalled game: its number counting from 1, its tick and its wave. */
export interface ScheduledSpawn {
  readonly n: number;
  readonly tick: number;
  readonly wave: number;
}

/** Whether the field held no enemy at the end of `tick`, as a scenario saw it. */
export type FieldClear = (tick: number) => boolean;

/** A `FieldClear` from the enemies a scenario saw after each tick: `alive[i]` after tick `i + 1`. */
export function clearAfter(alive: readonly number[]): FieldClear {
  return (tick) => alive[tick - 1] === 0;
}

/** Enemies in wave `wave`, counting from 1. */
export function waveSizeOf(wave: number): number {
  return WAVE_FIRST_SIZE + (wave - 1) * WAVE_SIZE_STEP;
}

/** Health (or armour) an enemy with `base` of it spawns with in wave `wave`. */
export function rampedHealth(base: number, wave: number): number {
  return Math.round(base * (1 + WAVE_HEALTH_STEP * (wave - 1)));
}

/**
 * Every spawn up to and including `lastTick` of a game where nobody calls a wave: wave 1 from tick 1, spawns
 * `SPAWN_INTERVAL_TICKS` apart within a wave, and `WAVE_BREAK_TICKS` from the first tick after a wave's last spawn that
 * ends with the field clear to the next wave's first.
 */
export function spawnSchedule(lastTick: number, fieldClear: FieldClear): ScheduledSpawn[] {
  const spawns: ScheduledSpawn[] = [];
  let start = 1;
  for (let wave = 1; start <= lastTick; wave++) {
    const size = waveSizeOf(wave);
    for (let i = 0; i < size; i++) {
      const tick = start + i * SPAWN_INTERVAL_TICKS;
      if (tick > lastTick) return spawns;
      spawns.push({ n: spawns.length + 1, tick, wave });
    }
    let clear = start + (size - 1) * SPAWN_INTERVAL_TICKS + 1;
    while (clear <= lastTick && !fieldClear(clear)) clear += 1;
    start = clear + WAVE_BREAK_TICKS;
  }
  return spawns;
}

/** The first `count` spawns of an uncalled game, which must all fall by `lastTick`. */
export function firstSpawns(count: number, fieldClear: FieldClear, lastTick: number): ScheduledSpawn[] {
  const spawns = spawnSchedule(lastTick, fieldClear).slice(0, count);
  if (spawns.length < count) throw new Error(`only ${spawns.length} of ${count} spawns by tick ${lastTick}`);
  return spawns;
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

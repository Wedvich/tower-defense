import { describe, expect, it } from 'vitest';
import { ENEMY_TYPES, TOWER_DAMAGE, WAVE_BREAK_TICKS } from '../config.ts';
import { breakTicksSkipped, callWaveReward, canCallWave, waveHealth, waveSize } from './wave.ts';

describe('waveSize', () => {
  it('starts at 6 and adds 1 a wave', () => {
    expect([1, 2, 3, 4, 5, 10].map(waveSize)).toEqual([6, 7, 8, 9, 10, 15]);
  });
});

describe('waveHealth', () => {
  it('adds 10% of base health (or armour) a wave, rounded to whole health', () => {
    expect([1, 2, 6, 7, 11].map((wave) => waveHealth(ENEMY_TYPES.grunt.health, wave))).toEqual([10, 11, 15, 16, 20]);
    expect([1, 2, 3, 8].map((wave) => waveHealth(ENEMY_TYPES.brute.health, wave))).toEqual([20, 22, 24, 34]);
    expect([1, 2, 3, 8].map((wave) => waveHealth(ENEMY_TYPES.brute.armour, wave))).toEqual([10, 11, 12, 17]);
    // 7 × 1.15 = 8.05 → 8; 5 × 1.1 = 5.5 → 6.
    expect(waveHealth(7, 2.5)).toBe(8);
    expect(waveHealth(5, 2)).toBe(6);
  });

  it('gives a grunt the hit steps Martin accepted: 2 hits in wave 1, 3 in waves 2–6, 4 in waves 7–11', () => {
    const hits = (wave: number): number => Math.ceil(waveHealth(ENEMY_TYPES.grunt.health, wave) / TOWER_DAMAGE);
    expect(Array.from({ length: 11 }, (_, i) => hits(i + 1))).toEqual([2, 3, 3, 3, 3, 3, 4, 4, 4, 4, 4]);
  });
});

describe('canCallWave', () => {
  it('is true after the last spawn while the field clears, and in a break that ends after the next tick', () => {
    const spawner = { nextSpawnTick: 1_000, spawned: 6, wave: 1, leftInWave: 0 };
    expect(canCallWave(spawner, 500)).toBe(true);
    expect(canCallWave(spawner, 998)).toBe(true);
    expect(canCallWave(spawner, 999)).toBe(false);
    expect(canCallWave({ ...spawner, leftInWave: 3 }, 500)).toBe(false);
    expect(canCallWave({ ...spawner, wave: 0, spawned: 0 }, 500)).toBe(false);
    // After the last spawn, enemies still on the field: no break yet, but callable.
    expect(canCallWave({ ...spawner, nextSpawnTick: null }, 500)).toBe(true);
    expect(canCallWave({ ...spawner, nextSpawnTick: null, leftInWave: 3 }, 500)).toBe(false);
    // Before setupGame starts the spawner.
    expect(canCallWave({ nextSpawnTick: null, spawned: 0, wave: 0, leftInWave: 0 }, 500)).toBe(false);
  });
});

describe('breakTicksSkipped and callWaveReward', () => {
  const spawner = { nextSpawnTick: 1_000, spawned: 6, wave: 1, leftInWave: 0 };

  it('skips the whole break while the field clears, the ticks left in a break, and nothing when canCallWave is false', () => {
    expect(breakTicksSkipped({ ...spawner, nextSpawnTick: null }, 500)).toBe(WAVE_BREAK_TICKS);
    expect(breakTicksSkipped(spawner, 766)).toBe(234);
    expect(breakTicksSkipped(spawner, 998)).toBe(2);
    expect(breakTicksSkipped(spawner, 999)).toBe(0);
    expect(breakTicksSkipped({ ...spawner, leftInWave: 3 }, 500)).toBe(0);
    expect(breakTicksSkipped({ nextSpawnTick: null, spawned: 0, wave: 0, leftInWave: 0 }, 500)).toBe(0);
  });

  it('pays 1 gold per whole CALL_WAVE_TICKS_PER_GOLD skipped, so at most 10 for a 10 s break', () => {
    expect(callWaveReward({ ...spawner, nextSpawnTick: null }, 500)).toBe(10);
    expect(callWaveReward(spawner, 1_000 - 234)).toBe(3);
    expect(callWaveReward(spawner, 1_000 - 114)).toBe(1);
    expect(callWaveReward(spawner, 1_000 - 60)).toBe(1);
    expect(callWaveReward(spawner, 1_000 - 59)).toBe(0);
    expect(callWaveReward({ ...spawner, leftInWave: 3 }, 500)).toBe(0);
  });
});

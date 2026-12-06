import { describe, expect, it } from 'vitest';
import { ENEMY_TYPES, TOWER_DAMAGE } from '../config.ts';
import { canCallWave, waveHealth, waveSize } from './wave.ts';

describe('waveSize', () => {
  it('starts at 6 and adds 1 a wave', () => {
    expect([1, 2, 3, 4, 5, 10].map(waveSize)).toEqual([6, 7, 8, 9, 10, 15]);
  });
});

describe('waveHealth', () => {
  it('adds 10% of base health a wave, rounded to whole health', () => {
    expect([1, 2, 6, 7, 11].map((wave) => waveHealth(ENEMY_TYPES.grunt.health, wave))).toEqual([10, 11, 15, 16, 20]);
    expect([1, 2, 3, 8].map((wave) => waveHealth(ENEMY_TYPES.brute.health, wave))).toEqual([40, 44, 48, 68]);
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

import { describe, expect, it } from 'vitest';
import { Enemy, Health, LeakCost } from '../../src/sim/components.ts';
import { ENEMY_TYPES, type EnemyType } from '../../src/sim/config.ts';
import {
  createWorld,
  enqueueCommand,
  Position,
  Renderable,
  selectEvents,
  selectHud,
  setupGame,
  Speed,
  step,
  type Entity,
  type GameEvent,
  type Hud,
  type World,
} from '../../src/sim/index.ts';
import { rampedHealth } from './waveSchedule.ts';

// Wave scenarios from #275 (epic #264) for #274, seed 1. The first three waves' sizes and the break are pinned as
// numbers, as the issue states them: tuning them should be a visible change here.
const SEED = 1;
const FIRST_SIZES = [6, 7, 8];
const BREAK_TICKS = 600;
const SPAWN_INTERVAL = 90;

function newGame(): World {
  const world = createWorld({ seed: SEED });
  setupGame(world);
  return world;
}

/** A new game with its tower removed, so nothing dies and every enemy is seen at full health. */
function newGameWithoutTower(): World {
  const world = newGame();
  const towers = [...world.query(Position, Renderable)].filter(([, , { assetId }]) => assetId === 'tower.basic');
  expect(towers).toHaveLength(1);
  for (const [tower] of towers) world.destroy(tower);
  return world;
}

function eventsOf<T extends GameEvent['type']>(world: World, type: T): Extract<GameEvent, { type: T }>[] {
  return selectEvents(world).filter((event): event is Extract<GameEvent, { type: T }> => event.type === type);
}

function typeOf(assetId: string): EnemyType {
  const type = Object.values(ENEMY_TYPES).find((row) => row.assetId === assetId);
  if (type === undefined) throw new Error(`no enemy type for ${assetId}`);
  return type;
}

type Spawn = { entity: Entity; tick: number; wave: number; assetId: string };

/** Steps once and returns the enemies that appeared on that tick, with the wave the HUD reads after it. */
function stepAndSpawns(world: World, seen: Set<Entity>): Spawn[] {
  step(world);
  const { tick, wave } = selectHud(world);
  const spawns: Spawn[] = [];
  for (const [entity, , { assetId }] of world.query(Enemy, Renderable)) {
    if (seen.has(entity)) continue;
    seen.add(entity);
    spawns.push({ entity, tick, wave, assetId });
  }
  return spawns;
}

/** Spawn ticks grouped by wave, for `waves` waves. */
function ticksByWave(spawns: readonly Spawn[], waves: number): number[][] {
  return Array.from({ length: waves }, (_, i) => spawns.filter(({ wave }) => wave === i + 1).map(({ tick }) => tick));
}

/** `count` ticks `SPAWN_INTERVAL` apart from `start`. */
function spaced(start: number, count: number): number[] {
  return Array.from({ length: count }, (_, i) => start + i * SPAWN_INTERVAL);
}

describe('waves (#274, #275)', () => {
  it('sends waves of 6, 7 and 8 enemies 1.5 s apart, each starting 10 s after the last one’s field is clear', () => {
    const world = newGameWithoutTower();
    const seen = new Set<Entity>();
    const spawns: Spawn[] = [];
    const started: Extract<GameEvent, { type: 'waveStarted' }>[] = [];
    const leaks: number[] = [];
    const huds = new Map<number, Hud>();
    while (started.length < 4) {
      spawns.push(...stepAndSpawns(world, seen));
      started.push(...eventsOf(world, 'waveStarted'));
      leaks.push(...eventsOf(world, 'enemyLeaked').map(({ tick }) => tick));
      const hud = selectHud(world);
      huds.set(hud.tick, hud);
    }

    // Towerless, so each wave's field clears on its last leak; the next wave starts a break after that (#568).
    const clears = [1780, 4249, 6808];
    const starts = [1, ...clears.map((tick) => tick + BREAK_TICKS)];
    expect(started).toEqual(starts.map((tick, i) => ({ type: 'waveStarted', wave: i + 1, size: [...FIRST_SIZES, 9][i], tick })));
    expect(ticksByWave(spawns, 3)).toEqual(FIRST_SIZES.map((size, i) => spaced(starts[i] ?? 0, size)));

    for (const [i, size] of FIRST_SIZES.entries()) {
      const start = starts[i] ?? 0;
      const lastSpawn = start + (size - 1) * SPAWN_INTERVAL;
      const clear = clears[i] ?? 0;
      const nextStart = starts[i + 1] ?? 0;
      expect(leaks.filter((tick) => tick > start && tick < nextStart).at(-1)).toBe(clear);
      // Between this wave's spawns: spawning, nothing to call.
      expect(huds.get(start + 1)).toMatchObject({ wave: i + 1, wavePhase: 'spawning', breakSecondsLeft: 0, canCallWave: false, enemiesLeft: size });
      expect(huds.get(lastSpawn - 1)).toMatchObject({ wave: i + 1, wavePhase: 'spawning', canCallWave: false });
      // From the last spawn until the field is clear: still spawning, no countdown, but the next wave may be called.
      expect(huds.get(lastSpawn)).toMatchObject({ wave: i + 1, wavePhase: 'spawning', breakSecondsLeft: 0, canCallWave: true, enemiesLeft: size });
      expect(huds.get(clear - 1)).toMatchObject({ wave: i + 1, wavePhase: 'spawning', breakSecondsLeft: 0, canCallWave: true, enemiesLeft: 1 });
      // The break runs from the tick the field clears, counting down 10 s to the next wave.
      expect(huds.get(clear)).toMatchObject({ wave: i + 1, wavePhase: 'break', breakSecondsLeft: 10, canCallWave: true, enemiesLeft: 0 });
      expect(huds.get(clear + BREAK_TICKS / 2)).toMatchObject({ wavePhase: 'break', breakSecondsLeft: 5, canCallWave: true });
      expect(huds.get(nextStart - 1)).toMatchObject({ wave: i + 1, wavePhase: 'break', breakSecondsLeft: 1 / 60 });
      expect(huds.get(nextStart)).toMatchObject({ wave: i + 2, wavePhase: 'spawning', breakSecondsLeft: 0 });
    }
  });

  it('starts the next wave on the next tick when callWave comes after the last spawn or in a break, and ignores it while a wave spawns', () => {
    const world = newGameWithoutTower();
    const seen = new Set<Entity>();
    const spawns: Spawn[] = [];
    const started: Extract<GameEvent, { type: 'waveStarted' }>[] = [];
    const run = (ticks: number): void => {
      for (let i = 0; i < ticks; i++) {
        spawns.push(...stepAndSpawns(world, seen));
        started.push(...eventsOf(world, 'waveStarted'));
      }
    };

    // Mid wave 1: ignored, so wave 1 keeps its 1.5 s spacing.
    run(100);
    expect(selectHud(world)).toMatchObject({ tick: 100, wavePhase: 'spawning', canCallWave: false });
    enqueueCommand(world, { type: 'callWave' });
    // Past wave 1's last spawn, its enemies still walking: no break yet, but callable.
    run(500);
    expect(selectHud(world)).toMatchObject({ tick: 600, wave: 1, wavePhase: 'spawning', canCallWave: true, enemiesLeft: 6 });
    enqueueCommand(world, { type: 'callWave' });
    run(1);
    expect(selectHud(world)).toMatchObject({ tick: 601, wave: 2, wavePhase: 'spawning', canCallWave: false, enemiesLeft: 6 + 7 });
    // Until both waves' enemies have leaked, into the break.
    while (selectHud(world).wavePhase !== 'break') run(1);
    const clear = selectHud(world).tick;
    expect(clear).toBeGreaterThan(601 + 6 * SPAWN_INTERVAL);
    // In the break: called again 2 s in, wave 3 starts on the next tick.
    run(2 * 60);
    expect(selectHud(world)).toMatchObject({ wave: 2, wavePhase: 'break', breakSecondsLeft: 8, canCallWave: true });
    enqueueCommand(world, { type: 'callWave' });
    run(1);

    expect(started).toEqual([
      { type: 'waveStarted', wave: 1, size: 6, tick: 1 },
      { type: 'waveStarted', wave: 2, size: 7, tick: 601 },
      { type: 'waveStarted', wave: 3, size: 8, tick: clear + 2 * 60 + 1 },
    ]);
    // A called wave keeps its own spacing and size.
    expect(ticksByWave(spawns, 3)).toEqual([spaced(1, 6), spaced(601, 7), [clear + 2 * 60 + 1]]);
  });

  it('spawns each wave’s enemies with 10% more health than the wave before, rounded, and the rest of their stats unchanged', () => {
    const world = newGameWithoutTower();
    const seen = new Set<Entity>();
    const spawns: { wave: number; assetId: string; health: unknown; tilesPerSecond: unknown; meterFill: unknown }[] = [];
    // Five waves: 6 + 7 + 8 + 9 + 10 enemies.
    while (spawns.length < 40) {
      for (const { entity, wave, assetId } of stepAndSpawns(world, seen)) {
        spawns.push({
          wave,
          assetId,
          health: world.get(entity, Health),
          tilesPerSecond: world.get(entity, Speed)?.tilesPerSecond,
          meterFill: world.get(entity, LeakCost)?.fill,
        });
      }
    }
    expect(spawns.at(-1)?.wave).toBe(5);
    expect(spawns).toEqual(
      spawns.map(({ wave, assetId }) => {
        const type = typeOf(assetId);
        const health = rampedHealth(type.health, wave);
        return { wave, assetId, health: { current: health, max: health }, tilesPerSecond: type.tilesPerSecond, meterFill: type.meterFill };
      }),
    );
    // The ramp as #274 states it for a grunt: 10, 11, 12, 13, 14 health in waves 1–5.
    const gruntHealth = [1, 2, 3, 4, 5].map((wave) =>
      spawns.filter((spawn) => spawn.wave === wave && spawn.assetId === ENEMY_TYPES.grunt.assetId).map(({ health }) => health),
    );
    expect(gruntHealth.map((healths) => healths[0])).toEqual([10, 11, 12, 13, 14].map((health) => ({ current: health, max: health })));
    // Brutes ramp too: seed 1 has one in every wave here.
    expect(spawns.filter(({ assetId }) => assetId === ENEMY_TYPES.brute.assetId).length).toBeGreaterThan(0);
  });

  /*
   * The starting tower against waves, seed 1, no commands, on the lanes to the crater (#448), behind the fog (#455): it
   * can't shoot into the locked west region, only at what has crossed into the start region. Wave 1 loses its fourth
   * enemy, a grunt, which is the game's first leak, at tick 1600, while wave 1's last enemies are still on the field
   * (before #568 the break ran from the last spawn, so wave 2 had spawned by then); wave 2 loses two. Wave 3 opens with a brute that soaks bolts and leaks, and the tower falls behind: every wave 3 enemy leaks.
   * Before the fog the tower held wave 1 in full and lost only wave 2's last grunt, at tick 2920.
   */
  it('first leaks at tick 1600, before wave 1’s field is clear: its fourth enemy, a grunt; loses one of wave 1 and two of wave 2, and falls behind in wave 3', () => {
    const world = newGame();
    const seen = new Set<Entity>();
    const waveOf = new Map<Entity, Spawn>();
    const tally = new Map<number, { spawned: number; killed: number; leaked: number }>();
    let firstLeak: { tick: number; hudWave: number; wavePhase: string; spawn: Spawn | undefined } | undefined;
    const resolved = (wave: number): boolean => {
      const row = tally.get(wave);
      return row !== undefined && row.killed + row.leaked === FIRST_SIZES[wave - 1];
    };
    for (let i = 0; i < 36_000 && !(resolved(1) && resolved(2) && resolved(3)); i++) {
      for (const spawn of stepAndSpawns(world, seen)) {
        waveOf.set(spawn.entity, spawn);
        const row = tally.get(spawn.wave) ?? { spawned: 0, killed: 0, leaked: 0 };
        tally.set(spawn.wave, { ...row, spawned: row.spawned + 1 });
      }
      const hud = selectHud(world);
      for (const event of selectEvents(world)) {
        if (event.type !== 'enemyKilled' && event.type !== 'enemyLeaked') continue;
        const spawn = waveOf.get(event.entity);
        if (spawn === undefined) throw new Error(`no spawn for ${event.type} on tick ${event.tick}`);
        const row = tally.get(spawn.wave) ?? { spawned: 0, killed: 0, leaked: 0 };
        if (event.type === 'enemyKilled') tally.set(spawn.wave, { ...row, killed: row.killed + 1 });
        if (event.type !== 'enemyLeaked') continue;
        tally.set(spawn.wave, { ...row, leaked: row.leaked + 1 });
        firstLeak ??= { tick: event.tick, hudWave: hud.wave, wavePhase: hud.wavePhase, spawn };
      }
    }

    expect(firstLeak).toEqual({
      tick: 1600,
      hudWave: 1,
      wavePhase: 'spawning',
      spawn: { entity: expect.any(Number), tick: 1 + 3 * SPAWN_INTERVAL, wave: 1, assetId: ENEMY_TYPES.grunt.assetId },
    });
    expect([1, 2, 3].map((wave) => tally.get(wave))).toEqual([
      { spawned: 6, killed: 5, leaked: 1 },
      { spawned: 7, killed: 5, leaked: 2 },
      { spawned: 8, killed: 0, leaked: 8 },
    ]);
  });
});

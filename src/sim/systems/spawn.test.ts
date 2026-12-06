import { describe, expect, it } from 'vitest';
import { enqueueCommand } from '../commands.ts';
import { Bounty, Enemy, Facing, Health, LeakCost, PathProgress, Position, PreviousFacing, PreviousPosition, Renderable, Speed } from '../components.ts';
import {
  BRUTE_BAG_SIZE,
  BRUTES_PER_BAG,
  CALL_WAVE_TICKS_PER_GOLD,
  ENEMY_HEALTH,
  ENEMY_SPEED,
  ENEMY_TYPES,
  SPAWN_INTERVAL_TICKS,
  TICK_RATE,
  WAVE_BREAK_TICKS,
  WAVE_FIRST_SIZE,
  WAVE_HEALTH_STEP,
  type EnemyTypeName,
} from '../config.ts';
import type { World } from '../ecs/world.ts';
import type { GameEvent } from '../events.ts';
import { FIRST_MAP } from '../map/first.ts';
import type { MapDef } from '../map/types.ts';
import { selectClock, selectEvents, selectHud, type Hud } from '../selectors.ts';
import { setupGame } from '../setup.ts';
import { Spawner } from '../singletons.ts';
import { createWorld, serialize, step } from '../world.ts';
import { laneOpenWave } from '../utils/lane.ts';
import { spawnType } from './spawn.ts';
import { grassRegion, START_LANE, START_LANE_INDEX, stepN, useMap } from './testing.ts';

function enemyCount(world: ReturnType<typeof createWorld>): number {
  return [...world.query(Enemy)].length;
}

describe('Spawn', () => {
  it('spawns a full enemy at the first waypoint on the first gameplay tick', () => {
    const world = createWorld({ seed: 1 });
    setupGame(world);
    expect(enemyCount(world)).toBe(0);

    step(world);

    const [entity] = [...world.query(Enemy)].map(([e]) => e);
    if (entity === undefined) throw new Error('no enemy spawned');
    expect(world.get(entity, Position)).toEqual(START_LANE.waypoints[0]);
    expect(world.get(entity, PreviousPosition)).toEqual(START_LANE.waypoints[0]);
    expect(world.get(entity, Facing)).toEqual({ angle: 0 });
    expect(world.get(entity, PreviousFacing)).toEqual({ angle: 0 });
    expect(world.get(entity, Health)).toEqual({ current: ENEMY_HEALTH, max: ENEMY_HEALTH });
    expect(world.get(entity, PathProgress)).toEqual({ lane: START_LANE_INDEX, distance: 0 });
    expect(world.get(entity, Speed)).toEqual({ tilesPerSecond: ENEMY_SPEED });
    expect(world.get(entity, Renderable)).toEqual({ assetId: 'enemy.grunt' });
  });

  it('keeps a grunt’s PreviousFacing one tick behind its Facing, through its first corner', () => {
    // No tower, so the grunt lives to reach the corner.
    const world = createWorld({ seed: 1 });
    world.singleton(Spawner).nextSpawnTick = 1;
    step(world);
    const [grunt] = [...world.query(Enemy)].map(([e]) => e);
    if (grunt === undefined) throw new Error('no enemy spawned');

    let last = world.get(grunt, Facing)?.angle;
    let turns = 0;
    while (turns === 0) {
      step(world);
      const facing = world.get(grunt, Facing)?.angle;
      if (facing === undefined) throw new Error('grunt gone before its first corner');
      expect(world.get(grunt, PreviousFacing)?.angle).toBe(last);
      if (facing !== last) turns++;
      last = facing;
    }
  });

  it('never spawns in a world without setupGame', () => {
    const empty = createWorld({ seed: 1 });
    stepN(empty, SPAWN_INTERVAL_TICKS * 3);
    expect(enemyCount(empty)).toBe(0);
    expect(selectHud(empty)).toMatchObject({ wave: 0, wavePhase: 'spawning', breakSecondsLeft: 0, canCallWave: false });
  });
});

type SpawnRecord = { tick: number; wave: number; assetId: string; maxHealth: number | undefined; stats: unknown };

/**
 * Steps a towerless world (nothing dies, so every spawn stays inspectable on its spawn tick) until `count` enemies have
 * spawned, with `before` run ahead of each step. Records each spawn and every `waveStarted`.
 */
function recordSpawns(world: World, count: number, before: (world: World) => void = () => undefined): { spawns: SpawnRecord[]; waves: GameEvent[] } {
  const spawns: SpawnRecord[] = [];
  const waves: GameEvent[] = [];
  const seen = new Set([...world.query(Enemy)].map(([entity]) => entity));
  for (let guard = 0; spawns.length < count; guard++) {
    if (guard > 100_000) throw new Error(`only ${spawns.length} spawns`);
    before(world);
    step(world);
    waves.push(...selectEvents(world).filter(({ type }) => type === 'waveStarted'));
    for (const [entity, , { assetId }] of world.query(Enemy, Renderable)) {
      if (seen.has(entity)) continue;
      seen.add(entity);
      const stats = { health: world.get(entity, Health), speed: world.get(entity, Speed), leak: world.get(entity, LeakCost), bounty: world.get(entity, Bounty) };
      spawns.push({ tick: selectClock(world).tick, wave: selectHud(world).wave, assetId, maxHealth: world.get(entity, Health)?.max, stats });
    }
  }
  return { spawns, waves };
}

function towerless(seed = 1): World {
  const world = createWorld({ seed });
  world.singleton(Spawner).nextSpawnTick = 1;
  return world;
}

/** Steps to the current wave's last spawn. */
function toLastSpawn(world: World): void {
  step(world);
  while (world.singleton(Spawner).leftInWave > 0) step(world);
}

/** Removes every enemy at once, as if they all died on the tick the world is on. */
function clearField(world: World): void {
  for (const [entity] of [...world.query(Enemy)]) world.destroy(entity);
}

/** Steps to the current wave's last spawn and clears the field there, so the world is on the first tick of a break. */
function toBreak(world: World): void {
  toLastSpawn(world);
  clearField(world);
}

describe('Spawn waves', () => {
  it('spawns waves of 6, 7, 8 and 9 enemies, SPAWN_INTERVAL_TICKS apart, with WAVE_BREAK_TICKS from the tick the field clears to the next one’s first', () => {
    // Towerless: nothing dies, so each wave's field clears on the tick its last enemy leaks, long after its last spawn.
    const world = towerless();
    const spawnTicks: number[][] = [];
    const clears: { tick: number; lastLeak: number | undefined }[] = [];
    let lastLeak: number | undefined;
    let onField = 0;
    while (spawnTicks.length < 5) {
      step(world);
      const { tick } = selectClock(world);
      const events = selectEvents(world);
      if (events.some(({ type }) => type === 'waveStarted')) spawnTicks.push([]);
      for (const event of events) if (event.type === 'enemyLeaked') lastLeak = event.tick;
      const count = enemyCount(world);
      if (count > onField) spawnTicks.at(-1)?.push(tick);
      if (onField > 0 && count === 0) clears.push({ tick, lastLeak });
      onField = count;
    }

    expect(WAVE_BREAK_TICKS).toBe(600);
    expect(spawnTicks.slice(0, 4).map((ticks) => ticks.length)).toEqual([6, 7, 8, 9]);
    for (const [wave, ticks] of spawnTicks.slice(0, 4).entries()) {
      const start = ticks[0] ?? 0;
      expect(ticks).toEqual(ticks.map((_, i) => start + i * SPAWN_INTERVAL_TICKS));
      const clear = clears[wave];
      if (clear === undefined) throw new Error(`wave ${wave + 1} never cleared`);
      // The field clears on the last leak, well past the wave's last spawn, and the next wave starts a full break later.
      expect(clear.lastLeak).toBe(clear.tick);
      expect(clear.tick).toBeGreaterThan((ticks.at(-1) ?? 0) + SPAWN_INTERVAL_TICKS);
      expect(spawnTicks[wave + 1]?.[0]).toBe(clear.tick + WAVE_BREAK_TICKS);
    }
  });

  it('starts the next wave WAVE_BREAK_TICKS after the tick the last enemy dies', () => {
    const world = towerless();
    toLastSpawn(world);
    stepN(world, 200);
    const alive = enemyCount(world);
    expect(alive).toBeGreaterThan(0);
    for (const [entity, , health] of [...world.query(Enemy, Health)]) world.add(entity, Health, { ...health, current: 0 });
    step(world);
    const deathTick = selectClock(world).tick;
    expect(selectEvents(world).filter(({ type }) => type === 'enemyKilled')).toHaveLength(alive);
    expect(enemyCount(world)).toBe(0);
    expect(selectHud(world)).toMatchObject({ wave: 1, wavePhase: 'break', breakSecondsLeft: WAVE_BREAK_TICKS / TICK_RATE, enemiesLeft: 0 });

    stepN(world, WAVE_BREAK_TICKS - 1);
    expect(selectHud(world)).toMatchObject({ wave: 1, wavePhase: 'break', breakSecondsLeft: 1 / TICK_RATE });
    step(world);
    expect(selectEvents(world)).toContainEqual({ type: 'waveStarted', wave: 2, size: 7, tick: deathTick + WAVE_BREAK_TICKS });
  });

  it('stays spawning from the last spawn until the field is clear, counting enemies left on the field and still to spawn', () => {
    const world = towerless();
    stepN(world, 1 + 2 * SPAWN_INTERVAL_TICKS);
    // Three spawned, three to come.
    expect(selectHud(world)).toMatchObject({ wave: 1, wavePhase: 'spawning', breakSecondsLeft: 0, canCallWave: false, enemiesLeft: 6 });

    toLastSpawn(world);
    expect(selectHud(world)).toMatchObject({ tick: 451, wave: 1, wavePhase: 'spawning', breakSecondsLeft: 0, canCallWave: true, enemiesLeft: 6 });

    // Each leak takes one off, and the phase holds until the last.
    const left = [selectHud(world).enemiesLeft];
    while (selectHud(world).wavePhase === 'spawning') {
      step(world);
      const hud = selectHud(world);
      if (left.at(-1) !== hud.enemiesLeft) left.push(hud.enemiesLeft);
      if (hud.wavePhase === 'spawning') expect(hud).toMatchObject({ breakSecondsLeft: 0, canCallWave: true });
    }
    expect(left).toEqual([6, 5, 4, 3, 2, 1, 0]);
    expect(selectHud(world)).toMatchObject({ wave: 1, wavePhase: 'break', breakSecondsLeft: WAVE_BREAK_TICKS / TICK_RATE, enemiesLeft: 0 });
    stepN(world, 60);
    expect(selectHud(world)).toMatchObject({ wavePhase: 'break', breakSecondsLeft: 9, enemiesLeft: 0, canCallWave: true });
  });

  it('starts the next wave on the next tick when callWave comes after the last spawn, with enemies still on the field', () => {
    const world = towerless();
    toLastSpawn(world);
    stepN(world, 100);
    expect(selectHud(world)).toMatchObject({ tick: 551, wavePhase: 'spawning', canCallWave: true, enemiesLeft: 6 });
    enqueueCommand(world, { type: 'callWave' });
    step(world);
    expect(selectEvents(world)).toContainEqual({ type: 'waveStarted', wave: 2, size: 7, tick: 552 });
    // The new wave spawns among the last wave's enemies, and counts them as left.
    expect(selectHud(world)).toMatchObject({ wave: 2, wavePhase: 'spawning', canCallWave: false, enemiesLeft: 6 + 7 });
  });

  it('starts wave 1 with the game, its first enemy on the first gameplay tick', () => {
    const world = createWorld({ seed: 1 });
    setupGame(world);
    expect(selectHud(world)).toMatchObject({ wave: 0, wavePhase: 'spawning', canCallWave: false });
    step(world);
    expect(selectEvents(world)).toContainEqual({ type: 'waveStarted', wave: 1, size: WAVE_FIRST_SIZE, tick: 1 });
    expect(selectHud(world)).toMatchObject({ wave: 1, wavePhase: 'spawning', breakSecondsLeft: 0, canCallWave: false });
    expect(enemyCount(world)).toBe(1);
  });

  it('breaks at once when the field is clear at the last spawn, and counts the break down in game seconds at any speed, holding it while paused', () => {
    for (const speed of [1, 4]) {
      const world = towerless();
      enqueueCommand(world, { type: 'setSpeed', speed });
      toBreak(world);
      expect(selectClock(world)).toMatchObject({ speed, tick: 451 });
      expect(selectHud(world)).toMatchObject({ wave: 1, wavePhase: 'break', breakSecondsLeft: WAVE_BREAK_TICKS / TICK_RATE, canCallWave: true });

      stepN(world, 60);
      expect(selectHud(world).breakSecondsLeft).toBe(9);

      enqueueCommand(world, { type: 'togglePause' });
      step(world); // still a gameplay step: pause takes effect from the next
      const held = selectHud(world);
      expect(held).toMatchObject({ paused: true, wave: 1, wavePhase: 'break', breakSecondsLeft: (WAVE_BREAK_TICKS - 61) / TICK_RATE });
      stepN(world, 1_000);
      expect(selectHud(world)).toEqual(held);
      enqueueCommand(world, { type: 'togglePause' });
      step(world); // resuming step: no tick

      const breakEnd = 451 + WAVE_BREAK_TICKS;
      stepN(world, breakEnd - selectClock(world).tick - 1);
      expect(selectHud(world)).toMatchObject({ wave: 1, wavePhase: 'break', breakSecondsLeft: 1 / TICK_RATE, canCallWave: false });
      step(world);
      expect(selectClock(world).tick).toBe(breakEnd);
      expect(selectHud(world)).toMatchObject({ wave: 2, wavePhase: 'spawning', breakSecondsLeft: 0 });
    }
  });

  it('starts the next wave on the next tick when callWave comes in a break, even while paused', () => {
    const world = towerless();
    toBreak(world);
    stepN(world, 100);
    enqueueCommand(world, { type: 'callWave' });
    step(world);
    expect(selectEvents(world)).toContainEqual({ type: 'waveStarted', wave: 2, size: 7, tick: 552 });
    expect(selectHud(world)).toMatchObject({ wave: 2, wavePhase: 'spawning', canCallWave: false });
    // The new wave keeps its own interval from its called start.
    const { spawns } = recordSpawns(world, 6);
    expect(spawns.map(({ tick }) => tick)).toEqual([1, 2, 3, 4, 5, 6].map((i) => 552 + i * SPAWN_INTERVAL_TICKS));

    toBreak(world);
    enqueueCommand(world, { type: 'togglePause' });
    step(world);
    const pausedAt = selectClock(world).tick;
    enqueueCommand(world, { type: 'callWave' });
    enqueueCommand(world, { type: 'callWave' });
    stepN(world, 50);
    expect(selectHud(world)).toMatchObject({ wave: 2, wavePhase: 'break', canCallWave: false });
    enqueueCommand(world, { type: 'togglePause' });
    step(world);
    step(world);
    expect(selectEvents(world)).toContainEqual({ type: 'waveStarted', wave: 3, size: 8, tick: pausedAt + 1 });
  });

  it('ignores callWave while a wave is spawning, and before the game starts', () => {
    const called = recordSpawns(towerless(), 13, (world) => enqueueCommand(world, { type: 'callWave' }));
    // From the break's first step on, each step's callWave lands; only the spawning ticks must match the plain schedule.
    const plain = recordSpawns(towerless(), 6);
    expect(called.spawns.slice(0, 6)).toEqual(plain.spawns);
    expect(called.spawns[6]?.tick).toBe(452);

    const world = createWorld({ seed: 1 });
    enqueueCommand(world, { type: 'callWave' });
    stepN(world, 10);
    expect(enemyCount(world)).toBe(0);
  });

  it('ramps health by WAVE_HEALTH_STEP a wave, rounded, and keeps speed, bounty and leak cost', () => {
    expect(WAVE_HEALTH_STEP).toBe(0.1);
    // callWave in every break, so 8 waves take 6 + 7 + … + 13 = 76 spawns at one break tick each.
    const { spawns } = recordSpawns(towerless(), 76, (world) => enqueueCommand(world, { type: 'callWave' }));
    const health = (wave: number, base: number): number => Math.round(base * (1 + 0.1 * (wave - 1)));
    for (const { wave, assetId, stats } of spawns) {
      const row = assetId === 'enemy.brute' ? ENEMY_TYPES.brute : ENEMY_TYPES.grunt;
      const max = health(wave, row.health);
      expect(stats).toEqual({ health: { current: max, max }, speed: { tilesPerSecond: row.tilesPerSecond }, leak: { fill: row.meterFill }, bounty: { gold: row.bounty } });
    }
    // A grunt's hit steps at 5 damage a bolt: 2 hits in wave 1, 3 in waves 2–6, 4 from wave 7.
    const gruntHealth = new Map(spawns.filter(({ assetId }) => assetId === 'enemy.grunt').map(({ wave, maxHealth }) => [wave, maxHealth]));
    expect([...gruntHealth]).toEqual([
      [1, 10],
      [2, 11],
      [3, 12],
      [4, 13],
      [5, 14],
      [6, 15],
      [7, 16],
      [8, 17],
    ]);
  });

  it('carries the brute bag on across waves: the nth spawn of the game has spawnType(seed, n), wherever the waves break', () => {
    const { spawns } = recordSpawns(towerless(7), 6 + 7 + 8 + 9);
    expect(spawns.map(({ assetId }) => assetId)).toEqual(Array.from({ length: 30 }, (_, i) => `enemy.${spawnType(7, i + 1)}`));
    expect(new Set(spawns.map(({ wave }) => wave))).toEqual(new Set([1, 2, 3, 4]));
  });

  it('goes back to wave 1 on restart, and replays the same waves for the same seed and commands', () => {
    function play(): string {
      const world = createWorld({ seed: 3 });
      setupGame(world);
      for (let i = 0; i < 4_000; i++) {
        if (i % 700 === 0) enqueueCommand(world, { type: 'callWave' });
        step(world);
      }
      return serialize(world);
    }
    expect(play()).toEqual(play());

    const restarted = createWorld({ seed: 3 });
    setupGame(restarted);
    expect(selectHud(restarted)).toMatchObject({ wave: 0, kills: 0, leaks: 0 });
    step(restarted);
    expect(selectHud(restarted).wave).toBe(1);
  });
});

describe('Spawn over lanes (#336, #450)', () => {
  const east = { waypoints: [{ x: 2, y: 3.5 }, { x: 12, y: 3.5 }] };
  const south = { waypoints: [{ x: 15.5, y: 2 }, { x: 15.5, y: 12 }] };

  /** A towerless world on a grass map with `east` and `south`, its first spawn due on tick 1. */
  function twoLanes(): World {
    const world = createWorld({ seed: 1 });
    useMap(world, { regions: [[grassRegion()]], start: { x: 0, y: 0 }, lanes: [east, south] });
    world.singleton(Spawner).nextSpawnTick = 1;
    return world;
  }

  /** Each new enemy's lane and spawn point, in spawn order, over `ticks` steps. */
  function spawnsOver(world: World, ticks: number): { lane: number; x: number; y: number }[] {
    const spawned = new Map<number, { lane: number; x: number; y: number }>();
    for (let i = 0; i < ticks; i++) {
      step(world);
      for (const [entity, progress, position] of world.query(PathProgress, Position)) {
        if (!spawned.has(entity)) spawned.set(entity, { lane: progress.lane, x: position.x, y: position.y });
      }
    }
    return [...spawned.values()];
  }

  it('spawns every enemy of wave 1 at the first lane’s spawn, and none on a lane not yet open', () => {
    const world = twoLanes();
    expect(spawnsOver(world, 3 * SPAWN_INTERVAL_TICKS + 1)).toEqual([
      { lane: 0, x: 2, y: 3.5 },
      { lane: 0, x: 2, y: 3.5 },
      { lane: 0, x: 2, y: 3.5 },
      { lane: 0, x: 2, y: 3.5 },
    ]);
  });

  it('opens the second lane with wave 6: laneOpened at its spawn on the wave’s first tick, then the lanes in turn', () => {
    const world = twoLanes();
    const spawner = world.singleton(Spawner);
    spawner.wave = 5;
    step(world);

    const events = selectEvents(world);
    expect(events.filter(({ type }) => type === 'waveStarted' || type === 'laneOpened')).toEqual([
      { type: 'waveStarted', wave: 6, size: 11, tick: 1 },
      { type: 'laneOpened', lane: 1, x: 15.5, y: 2, tick: 1 },
    ]);
    // The wave keeps its size: 11 enemies over both lanes, not 11 a lane.
    expect(spawnsOver(world, 10 * SPAWN_INTERVAL_TICKS).map(({ lane }) => lane)).toEqual([0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0]);
    expect(spawner.spawned).toBe(11);
    expect(selectHud(world)).toMatchObject({ wave: 6, canCallWave: true, lanesLive: 2, nextLaneWave: null });
  });

  it('emits no laneOpened for a wave that opens no lane, nor for wave 1', () => {
    const world = twoLanes();
    const opened: GameEvent[] = [];
    while (selectHud(world).wave < 5 || selectHud(world).wavePhase !== 'break') {
      step(world);
      opened.push(...selectEvents(world).filter(({ type }) => type === 'laneOpened'));
    }
    expect(opened).toEqual([]);
    expect(selectHud(world)).toMatchObject({ wave: 5, lanesLive: 1, nextLaneWave: 6 });
  });

  it('opens FIRST_MAP’s lanes W, N, E, S at waves 1, 6, 11 and 16, before each wave’s first spawn', () => {
    const world = towerless();
    const opened: GameEvent[] = [];
    const firstLane = new Map<number, number>();
    const seen = new Set<number>();
    while (selectHud(world).wave < 16) {
      step(world);
      const events = selectEvents(world);
      opened.push(...events.filter(({ type }) => type === 'laneOpened'));
      for (const event of events) {
        if (event.type === 'laneOpened') expect(selectHud(world)).toMatchObject({ wave: laneOpenWave(event.lane) });
      }
      for (const [entity, progress] of world.query(PathProgress)) {
        if (seen.has(entity)) continue;
        seen.add(entity);
        if (!firstLane.has(progress.lane)) firstLane.set(progress.lane, selectHud(world).wave);
      }
    }

    const spawnPoint = (lane: number): { x: number; y: number } => {
      const at = FIRST_MAP.lanes[lane]?.waypoints[0];
      if (at === undefined) throw new Error(`FIRST_MAP has no lane ${lane}`);
      return { x: at.x, y: at.y };
    };
    expect(opened).toEqual([
      { type: 'laneOpened', lane: 1, ...spawnPoint(1), tick: expect.any(Number) },
      { type: 'laneOpened', lane: 2, ...spawnPoint(2), tick: expect.any(Number) },
      { type: 'laneOpened', lane: 3, ...spawnPoint(3), tick: expect.any(Number) },
    ]);
    // A lane gets its first enemy in the wave it opens in.
    expect(Object.fromEntries(firstLane)).toEqual({ 0: 1, 1: 6, 2: 11, 3: 16 });
    expect(selectHud(world)).toMatchObject({ lanesLive: 4, nextLaneWave: null });
  });

  it('plays seed 1 the same with FIRST_MAP’s later lanes as without them, up to wave 6’s first spawn', () => {
    function play(def: MapDef): Omit<Hud, 'lanesLive' | 'nextLaneWave'> {
      const world = createWorld({ seed: 1 });
      useMap(world, def);
      setupGame(world);
      while (selectHud(world).wave < 6) step(world);
      // Only the schedule's own fields differ: FIRST_MAP has opened its second lane, the one-lane map has none to open.
      const { lanesLive: _lanesLive, nextLaneWave: _nextLaneWave, ...rest } = selectHud(world);
      return rest;
    }
    const withAll = play(FIRST_MAP);
    // Each break waits for the last enemy to die or leak (#568), so untouched play reaches wave 6 much later than 6,151.
    expect(withAll).toMatchObject({ wave: 6, tick: 12_770 });
    // Wave 6's first spawn is the game's 41st: lane 0 on both maps.
    expect(play({ ...FIRST_MAP, lanes: FIRST_MAP.lanes.slice(0, 1) })).toEqual(withAll);
  });
});

describe('spawnType', () => {
  const SEEDS = [0, 1, 2, 42, 1234, 0xffffffff];
  const types = (seed: number, count: number): EnemyTypeName[] => Array.from({ length: count }, (_, i) => spawnType(seed, i + 1));

  it('puts exactly BRUTES_PER_BAG brutes in every bag of BRUTE_BAG_SIZE spawns', () => {
    for (const seed of SEEDS) {
      const sequence = types(seed, BRUTE_BAG_SIZE * 500);
      for (let bag = 0; bag < 500; bag++) {
        const brutes = sequence.slice(bag * BRUTE_BAG_SIZE, (bag + 1) * BRUTE_BAG_SIZE).filter((type) => type === 'brute');
        expect(brutes).toHaveLength(BRUTES_PER_BAG);
      }
    }
  });

  it('never spawns more than 2 brutes in a row or 14 spawns without one, and uses every slot of the bag', () => {
    for (const seed of SEEDS) {
      let run = 0;
      let gap = 0;
      let longestRun = 0;
      let longestGap = 0;
      const slots = new Set<number>();
      for (let n = 1; n <= 20_000; n++) {
        if (spawnType(seed, n) === 'brute') {
          run++;
          gap = 0;
          slots.add((n - 1) % BRUTE_BAG_SIZE);
        } else {
          gap++;
          run = 0;
        }
        longestRun = Math.max(longestRun, run);
        longestGap = Math.max(longestGap, gap);
      }
      expect(longestRun).toBeLessThanOrEqual(2);
      expect(longestGap).toBeLessThanOrEqual(14);
      expect(slots.size).toBe(BRUTE_BAG_SIZE);
    }
  });

  it('gives the same sequence for the same seed, in any order it is asked', () => {
    const forwards = types(42, 64);
    const backwards = Array.from({ length: 64 }, (_, i) => spawnType(42, 64 - i)).reverse();
    expect(backwards).toEqual(forwards);
    expect(types(42, 64)).toEqual(forwards);
  });

  it('gives different sequences for different seeds', () => {
    const sequences = new Set(SEEDS.map((seed) => types(seed, 64).join()));
    expect(sequences.size).toBe(SEEDS.length);
  });
});

describe('callWave reward (#570)', () => {
  /** Sends `callWave` `times` times and steps once; returns the HUD's gold before and after, and the step's `waveCalled` events. */
  function call(world: World, times = 1): { before: number; after: number; events: GameEvent[] } {
    const before = selectHud(world).gold;
    for (let i = 0; i < times; i++) enqueueCommand(world, { type: 'callWave' });
    step(world);
    const events = selectEvents(world).filter(({ type }) => type === 'waveCalled');
    return { before, after: selectHud(world).gold, events };
  }

  it('pays the whole break, 10 gold, when called before the field is clear', () => {
    expect(CALL_WAVE_TICKS_PER_GOLD).toBe(TICK_RATE);
    const world = towerless();
    toLastSpawn(world);
    stepN(world, 100);
    expect(selectHud(world)).toMatchObject({ tick: 551, wavePhase: 'spawning', canCallWave: true, callReward: 10 });
    const { before, after, events } = call(world);
    expect(after - before).toBe(10);
    expect(events).toEqual([{ type: 'waveCalled', wave: 2, gold: 10, tick: 551 }]);
  });

  it('pays the whole break on the step the field clears, before Spawn stores the break’s end, then what the break has left', () => {
    const world = towerless();
    toBreak(world);
    expect(selectHud(world)).toMatchObject({ wavePhase: 'break', breakSecondsLeft: 10, callReward: 10 });
    step(world);
    // 599 ticks left: 9.98 s.
    expect(selectHud(world)).toMatchObject({ wavePhase: 'break', callReward: 9 });

    const fresh = towerless();
    toBreak(fresh);
    const { before, after, events } = call(fresh);
    expect(after - before).toBe(10);
    expect(events).toEqual([{ type: 'waveCalled', wave: 2, gold: 10, tick: 451 }]);
  });

  it('pays 1 gold per whole second of break left, down to 0, and still emits waveCalled for 0', () => {
    for (const [secondsLeft, gold] of [
      [3.9, 3],
      [1.9, 1],
      [0.9, 0],
    ] as const) {
      const world = towerless();
      toBreak(world);
      const breakEnd = selectClock(world).tick + WAVE_BREAK_TICKS;
      stepN(world, breakEnd - Math.round(secondsLeft * TICK_RATE) - selectClock(world).tick);
      const { tick } = selectClock(world);
      expect(selectHud(world)).toMatchObject({ wavePhase: 'break', breakSecondsLeft: secondsLeft, canCallWave: true, callReward: gold });
      const { before, after, events } = call(world);
      expect(after - before).toBe(gold);
      expect(events).toEqual([{ type: 'waveCalled', wave: 2, gold, tick }]);
    }
  });

  it('pays nothing and emits nothing for an ignored callWave: while spawning, or a second one in the same break', () => {
    const world = towerless();
    stepN(world, 100);
    expect(selectHud(world)).toMatchObject({ wavePhase: 'spawning', canCallWave: false, callReward: 0 });
    const spawning = call(world);
    expect(spawning.after).toBe(spawning.before);
    expect(spawning.events).toEqual([]);

    toBreak(world);
    stepN(world, 60);
    const twice = call(world, 2);
    expect(twice.after - twice.before).toBe(9);
    expect(twice.events).toHaveLength(1);

    // Paused, the tick holds, so a call on a later step falls in the same break.
    toBreak(world);
    enqueueCommand(world, { type: 'togglePause' });
    step(world);
    expect(call(world).events).toHaveLength(1);
    const again = call(world);
    expect(again.after).toBe(again.before);
    expect(again.events).toEqual([]);
    expect(selectHud(world)).toMatchObject({ canCallWave: false, callReward: 0 });
  });

  it('never calls before the game starts', () => {
    const world = createWorld({ seed: 1 });
    expect(call(world).events).toEqual([]);
    expect(selectHud(world).callReward).toBe(0);
  });
});

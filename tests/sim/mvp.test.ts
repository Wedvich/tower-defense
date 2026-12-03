import { beforeAll, describe, expect, it } from 'vitest';
import {
  createWorld,
  Position,
  Renderable,
  selectEvents,
  selectHud,
  serialize,
  setupGame,
  step,
  type Entity,
  type GameEvent,
  type Hud,
  type World,
} from '../../src/sim/index.ts';
import { Enemy } from '../../src/sim/components.ts';
import { BRUTE_BAG_SIZE, BRUTES_PER_BAG, ENEMY_SPEED, ENEMY_TYPES, TICK_RATE, TOWER_RANGE } from '../../src/sim/config.ts';
import { pathLength } from '../../src/sim/utils/path.ts';
import { field, startLane } from './startMap.ts';
import { TEN_MINUTE_GAME_TIMEOUT_MS } from './timeouts.ts';
import { firstSpawns, spawnedBy, spawnSchedule } from './waveSchedule.ts';

// MVP acceptance criteria from #12, seed 1 and default config.
// Defaults from #5 and #7: 20 lives, 1 life per grunt's leak; since #258 each bag of
// BRUTE_BAG_SIZE spawns holds BRUTES_PER_BAG brutes at seeded places, and a brute's leak costs its own row's lives. Tower at the centre of
// start-region tile (4, 12) since #448, in the crook of the west lane's first turn; its range is a balance knob, so it comes from config. Since #274 enemies come in waves, 90 ticks
// apart within a wave with a break between waves, so spawn counts come from the schedule in waveSchedule.ts.
const SEED = 1;
// Ticks an unhindered grunt takes to walk the whole path; float drift in the sim may add one more,
// which the leak loop's +10 slack covers.
const WALK_TICKS = Math.ceil((pathLength(startLane(createWorld({ seed: SEED })).waypoints) * TICK_RATE) / ENEMY_SPEED);
const STARTING_LIVES = 20;
/** Start-region local. */
const TOWER = { x: 4.5, y: 12.5 };
const TEN_MINUTES = 36_000;

function newGame(): World {
  const world = createWorld({ seed: SEED });
  setupGame(world);
  return world;
}

function withAsset(world: World, assetId: string): Entity[] {
  return [...world.query(Position, Renderable)]
    .filter(([, , renderable]) => renderable.assetId === assetId)
    .map(([entity]) => entity);
}

/** Every live enemy, grunt or brute. */
function enemies(world: World): Entity[] {
  return [...world.query(Enemy)].map(([entity]) => entity);
}

/** The lives an enemy's leak costs, from the enemy-type table by its model, not from the entity's own `LeakCost`. */
function leakCostOf(assetId: string): number {
  const type = Object.values(ENEMY_TYPES).find((row) => row.assetId === assetId);
  if (type === undefined) throw new Error(`no enemy type for ${assetId}`);
  return type.meterFill;
}

/** Every spawn of ten uncalled minutes. */
const SCHEDULE = spawnSchedule(TEN_MINUTES);

function eventsOf<T extends GameEvent['type']>(world: World, type: T): Extract<GameEvent, { type: T }>[] {
  return selectEvents(world).filter((event): event is Extract<GameEvent, { type: T }> => event.type === type);
}

type TickRecord = {
  tick: number;
  kills: number;
  leaks: number;
  lives: number;
  alive: number;
  killed: number;
  leaked: number;
  /** Lives the enemies that leaked this tick cost, by their types. */
  leakedCost: number;
};
type TenMinutes = { ticks: TickRecord[]; hud: Hud; serialized: string; leakedBrutes: number; spawnedBrutes: number };

/** Ten minutes of seed 1, with the HUD, the live enemies and the kill and leak events after every tick. */
function playTenMinutes(): TenMinutes {
  const world = newGame();
  const ticks: TickRecord[] = [];
  // Every enemy's model, kept from the tick before: a leaked enemy is gone by the time its event is read.
  const assets = new Map<Entity, string>();
  const brutes = new Set<Entity>();
  let leakedBrutes = 0;
  for (let i = 0; i < TEN_MINUTES; i++) {
    step(world);
    const { tick, kills, leaks, lives } = selectHud(world);
    const alive = enemies(world).length;
    const killed = eventsOf(world, 'enemyKilled').length;
    const leakEvents = eventsOf(world, 'enemyLeaked');
    let leakedCost = 0;
    for (const { entity } of leakEvents) {
      const assetId = assets.get(entity) ?? 'unknown';
      leakedCost += leakCostOf(assetId);
      if (assetId === ENEMY_TYPES.brute.assetId) leakedBrutes += 1;
    }
    for (const [entity, , { assetId }] of world.query(Enemy, Renderable)) {
      assets.set(entity, assetId);
      if (assetId === ENEMY_TYPES.brute.assetId) brutes.add(entity);
    }
    ticks.push({ tick, kills, leaks, lives, alive, killed, leaked: leakEvents.length, leakedCost });
  }
  return { ticks, hud: selectHud(world), serialized: serialize(world), leakedBrutes, spawnedBrutes: brutes.size };
}

describe('MVP loop (#12)', () => {
  // The ten-minute tests share one game of seed 1 instead of playing three: stepping is most of their cost (#129).
  let tenMinutes: TenMinutes = { ticks: [], hud: selectHud(newGame()), serialized: '', leakedBrutes: 0, spawnedBrutes: 0 };
  beforeAll(() => {
    tenMinutes = playTenMinutes();
  }, TEN_MINUTE_GAME_TIMEOUT_MS);

  // Seed 1's first bag puts its brute 3rd (#258), so its first enemy is a grunt; another seed's could be a brute.
  it('spawns an enemy (a grunt first, on seed 1) on tick 1 and then the rest of each wave 90 ticks apart, with a break between waves', () => {
    // 20 spawns reach into wave 3, so they cross two breaks.
    const expected = firstSpawns(20);
    const lastTick = expected.at(-1)?.tick ?? 0;
    const world = newGame();
    const seen = new Set<Entity>();
    const spawns: { tick: number; assetId: string }[] = [];
    for (let i = 0; i < lastTick + 1; i++) {
      step(world);
      for (const [enemy, , { assetId }] of world.query(Enemy, Renderable)) {
        if (seen.has(enemy)) continue;
        seen.add(enemy);
        spawns.push({ tick: selectHud(world).tick, assetId });
      }
    }
    expect(new Set(expected.map(({ wave }) => wave))).toEqual(new Set([1, 2, 3]));
    expect(spawns.map(({ tick }) => tick)).toEqual(expected.map(({ tick }) => tick));
    expect(spawns[0]?.assetId).toBe(ENEMY_TYPES.grunt.assetId);
  });

  it('lets a grunt out of the tower’s reach walk the whole path and leak, costing exactly 1 life', () => {
    const world = newGame();
    // Move the tower far west of the map: every point of the west lane is then more than its range away.
    const [tower] = withAsset(world, 'tower.basic');
    if (tower === undefined) throw new Error('no tower');
    for (const [entity, position] of world.query(Position)) {
      if (entity !== tower) continue;
      position.x = -20;
      position.y = 6;
    }

    step(world);
    const [grunt] = withAsset(world, 'enemy.grunt');
    if (grunt === undefined) throw new Error('no grunt after tick 1');

    let leak: GameEvent | undefined;
    for (let i = 0; i < WALK_TICKS + 10 && leak === undefined; i++) {
      step(world);
      expect(eventsOf(world, 'enemyHit')).toEqual([]);
      expect(withAsset(world, 'projectile.bolt')).toEqual([]);
      [leak] = eventsOf(world, 'enemyLeaked');
    }

    expect(leak).toMatchObject({ type: 'enemyLeaked', entity: grunt });
    expect(selectHud(world)).toMatchObject({ lives: STARTING_LIVES - 1, leaks: 1, kills: 0 });
    expect(world.exists(tower)).toBe(true);
  });

  it('kills the first grunt in range of the tower, with two hits, long before it reaches the exit', () => {
    const world = newGame();
    step(world);
    const [grunt] = withAsset(world, 'enemy.grunt');
    if (grunt === undefined) throw new Error('no grunt after tick 1');

    const hits: Extract<GameEvent, { type: 'enemyHit' }>[] = [];
    let killed: Extract<GameEvent, { type: 'enemyKilled' }> | undefined;
    for (let i = 0; i < WALK_TICKS && killed === undefined; i++) {
      step(world);
      hits.push(...eventsOf(world, 'enemyHit').filter((hit) => hit.entity === grunt));
      killed = eventsOf(world, 'enemyKilled').find((kill) => kill.entity === grunt);
    }

    if (killed === undefined) throw new Error('first grunt was never killed');
    expect(killed.tick).toBeLessThan(1 + WALK_TICKS);
    expect(hits.map(({ damage }) => damage)).toEqual([5, 5]);
    // A hit is where the bolt first touches the grunt's body, a little after the shot, so allow for the grunt walking on.
    const tower = field(world, TOWER);
    for (const { x, y } of [...hits, killed]) expect(Math.hypot(x - tower.x, y - tower.y)).toBeLessThan(TOWER_RANGE + 1);
    expect(world.exists(grunt)).toBe(false);
    expect(selectHud(world)).toMatchObject({ kills: 1, leaks: 0, lives: STARTING_LIVES });
  });

  it('never counts more kills and leaks than enemies spawned, and costs each leak its own type’s lives, over 10 minutes', () => {
    // Plain comparisons, one `expect` at the end: three `expect` calls a tick cost more than stepping (#129).
    const faults: string[] = [];
    let killEvents = 0;
    let leakEvents = 0;
    let livesLost = 0;
    for (const { tick, kills, leaks, lives, alive, killed, leaked, leakedCost } of tenMinutes.ticks) {
      killEvents += killed;
      leakEvents += leaked;
      livesLost += leakedCost;
      const spawned = spawnedBy(SCHEDULE, tick);
      if (!(kills + leaks <= spawned)) faults.push(`tick ${tick}: ${kills} kills + ${leaks} leaks > ${spawned} spawned`);
      if (kills + leaks + alive !== spawned) faults.push(`tick ${tick}: ${kills} kills + ${leaks} leaks + ${alive} alive ≠ ${spawned} spawned`);
      if (lives !== STARTING_LIVES - livesLost) faults.push(`tick ${tick}: ${lives} lives after ${leaks} leaks costing ${livesLost}`);
    }
    expect(faults).toEqual([]);
    expect(tenMinutes.ticks).toHaveLength(TEN_MINUTES);
    const { kills, leaks } = tenMinutes.hud;
    expect({ kills, leaks }).toEqual({ kills: killEvents, leaks: leakEvents });
    expect(kills).toBeGreaterThan(0);
    expect(leaks).toBeGreaterThan(0);
    // Brutes are in the mix, and some of them leak, so the costs above are not all grunts'. Every full bag holds
    // BRUTES_PER_BAG; a part-spawned last bag may hold any number up to that.
    const spawned = SCHEDULE.length;
    expect(tenMinutes.spawnedBrutes).toBeGreaterThanOrEqual(Math.floor(spawned / BRUTE_BAG_SIZE) * BRUTES_PER_BAG);
    expect(tenMinutes.spawnedBrutes).toBeLessThanOrEqual(Math.ceil(spawned / BRUTE_BAG_SIZE) * BRUTES_PER_BAG);
    expect(tenMinutes.leakedBrutes).toBeGreaterThan(0);
  });

  it('kills some enemies and lets some, but not all, leak over 10 minutes on seed 1', () => {
    // Sanity check only: no balance work yet (#176). Leak-rate bounds come back when balance work starts.
    expect(tenMinutes.hud.tick).toBe(TEN_MINUTES);
    const spawned = SCHEDULE.length;
    const { kills, leaks } = tenMinutes.hud;
    expect(kills).toBeGreaterThan(0);
    expect(leaks).toBeGreaterThan(0);
    expect(leaks).toBeLessThan(spawned);
  });

  it('gives identical serialize(world) for the same seed after 36,000 ticks', () => {
    // A second game of seed 1, unobserved, against the shared one that the selectors read every tick.
    const world = newGame();
    for (let i = 0; i < TEN_MINUTES; i++) step(world);
    expect(selectHud(world).tick).toBe(TEN_MINUTES);
    expect(tenMinutes.hud.tick).toBe(TEN_MINUTES);
    expect(serialize(world)).toBe(tenMinutes.serialized);
  }, TEN_MINUTE_GAME_TIMEOUT_MS);
});

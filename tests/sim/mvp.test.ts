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
import { ENEMY_SPEED, PATH_WAYPOINTS, TICK_RATE, TOWER_RANGE } from '../../src/sim/config.ts';
import { pathLength } from '../../src/sim/utils/path.ts';

// MVP acceptance criteria from #12, seed 1 and default config.
// Defaults from #5 and #7: a grunt every 90 ticks, 20 lives, 1 life per leak. Tower at the centre of
// tile (6, 6) since #65; its range is a balance knob, so it comes from config.
const SEED = 1;
const SPAWN_INTERVAL = 90;
// Ticks an unhindered grunt takes to walk the whole path; float drift in the sim may add one more,
// which the leak loop's +10 slack covers.
const WALK_TICKS = Math.ceil((pathLength(PATH_WAYPOINTS) * TICK_RATE) / ENEMY_SPEED);
const STARTING_LIVES = 20;
const TOWER = { x: 6.5, y: 6.5 };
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

/** Grunts spawned by the end of `tick`: the first on tick 1, then one every SPAWN_INTERVAL. */
function spawnedBy(tick: number): number {
  return tick < 1 ? 0 : 1 + Math.floor((tick - 1) / SPAWN_INTERVAL);
}

function eventsOf<T extends GameEvent['type']>(world: World, type: T): Extract<GameEvent, { type: T }>[] {
  return selectEvents(world).filter((event): event is Extract<GameEvent, { type: T }> => event.type === type);
}

type TickRecord = { tick: number; kills: number; leaks: number; lives: number; alive: number; killed: number; leaked: number };
type TenMinutes = { ticks: TickRecord[]; hud: Hud; serialized: string };

/** Ten minutes of seed 1, with the HUD, the live grunts and the kill and leak events after every tick. */
function playTenMinutes(): TenMinutes {
  const world = newGame();
  const ticks: TickRecord[] = [];
  for (let i = 0; i < TEN_MINUTES; i++) {
    step(world);
    const { tick, kills, leaks, lives } = selectHud(world);
    const alive = withAsset(world, 'enemy.grunt').length;
    const killed = eventsOf(world, 'enemyKilled').length;
    const leaked = eventsOf(world, 'enemyLeaked').length;
    ticks.push({ tick, kills, leaks, lives, alive, killed, leaked });
  }
  return { ticks, hud: selectHud(world), serialized: serialize(world) };
}

describe('MVP loop (#12)', () => {
  // The ten-minute tests share one game of seed 1 instead of playing three: stepping is most of their cost (#129).
  let tenMinutes: TenMinutes = { ticks: [], hud: selectHud(newGame()), serialized: '' };
  beforeAll(() => {
    tenMinutes = playTenMinutes();
  });

  it('spawns a grunt on tick 1 and then exactly one every 90 ticks', () => {
    const world = newGame();
    const seen = new Set<Entity>();
    const spawnTicks: number[] = [];
    for (let i = 0; i < SPAWN_INTERVAL * 20; i++) {
      step(world);
      for (const grunt of withAsset(world, 'enemy.grunt')) {
        if (seen.has(grunt)) continue;
        seen.add(grunt);
        spawnTicks.push(selectHud(world).tick);
      }
    }
    expect(spawnTicks).toEqual(Array.from({ length: 20 }, (_, i) => 1 + i * SPAWN_INTERVAL));
  });

  it('lets a grunt out of the tower’s reach walk the whole path and leak, costing exactly 1 life', () => {
    const world = newGame();
    // Move the tower far west of the map: every point of the U is then more than its range away.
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
    // A homing bolt lands a little after the shot, so allow for the grunt walking on while it flies.
    for (const { x, y } of [...hits, killed]) expect(Math.hypot(x - TOWER.x, y - TOWER.y)).toBeLessThan(TOWER_RANGE + 1);
    expect(world.exists(grunt)).toBe(false);
    expect(selectHud(world)).toMatchObject({ kills: 1, leaks: 0, lives: STARTING_LIVES });
  });

  it('never counts more kills and leaks than grunts spawned, over 10 minutes', () => {
    // Plain comparisons, one `expect` at the end: three `expect` calls a tick cost more than stepping (#129).
    const faults: string[] = [];
    let killEvents = 0;
    let leakEvents = 0;
    for (const { tick, kills, leaks, lives, alive, killed, leaked } of tenMinutes.ticks) {
      killEvents += killed;
      leakEvents += leaked;
      const spawned = spawnedBy(tick);
      if (!(kills + leaks <= spawned)) faults.push(`tick ${tick}: ${kills} kills + ${leaks} leaks > ${spawned} spawned`);
      if (kills + leaks + alive !== spawned) faults.push(`tick ${tick}: ${kills} kills + ${leaks} leaks + ${alive} alive ≠ ${spawned} spawned`);
      if (lives !== STARTING_LIVES - leaks) faults.push(`tick ${tick}: ${lives} lives after ${leaks} leaks`);
    }
    expect(faults).toEqual([]);
    expect(tenMinutes.ticks).toHaveLength(TEN_MINUTES);
    const { kills, leaks } = tenMinutes.hud;
    expect({ kills, leaks }).toEqual({ kills: killEvents, leaks: leakEvents });
    expect(kills).toBeGreaterThan(0);
    expect(leaks).toBeGreaterThan(0);
  });

  it('leaks within 2 points of 18.75% of grunts over 10 minutes on seed 1', () => {
    // #65 kept the 6-row U's balance (75 of 400 leaked) after deepening the U to 7 rows.
    expect(tenMinutes.hud.tick).toBe(TEN_MINUTES);
    const spawned = spawnedBy(TEN_MINUTES);
    expect(spawned).toBe(400);
    const leakPercent = (tenMinutes.hud.leaks / spawned) * 100;
    expect(leakPercent).toBeGreaterThanOrEqual(18.75 - 2);
    expect(leakPercent).toBeLessThanOrEqual(18.75 + 2);
  });

  it('gives identical serialize(world) for the same seed after 36,000 ticks', () => {
    // A second game of seed 1, unobserved, against the shared one that the selectors read every tick.
    const world = newGame();
    for (let i = 0; i < TEN_MINUTES; i++) step(world);
    expect(selectHud(world).tick).toBe(TEN_MINUTES);
    expect(tenMinutes.hud.tick).toBe(TEN_MINUTES);
    expect(serialize(world)).toBe(tenMinutes.serialized);
  });
});

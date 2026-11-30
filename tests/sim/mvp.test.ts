import { describe, expect, it } from 'vitest';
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
  type World,
} from '../../src/sim/index.ts';
import { ENEMY_SPEED, PATH_WAYPOINTS, TICK_RATE } from '../../src/sim/config.ts';

// MVP acceptance criteria from #12, seed 1 and default config.
// Defaults from #5 and #7: a grunt every 90 ticks, 20 lives, 1 life per leak, tower at (6.5, 6)
// with range 4.
const SEED = 1;
const SPAWN_INTERVAL = 90;
const PATH_LENGTH = PATH_WAYPOINTS.slice(1).reduce((sum, b, i) => {
  const a = PATH_WAYPOINTS[i];
  return a === undefined ? sum : sum + Math.hypot(b.x - a.x, b.y - a.y);
}, 0);
// Ticks an unhindered grunt takes to walk the whole path. Multiply before dividing so a whole result stays exact.
const WALK_TICKS = Math.ceil((PATH_LENGTH * TICK_RATE) / ENEMY_SPEED);
const STARTING_LIVES = 20;
const TOWER = { x: 6.5, y: 6 };
const TOWER_RANGE = 4;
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

describe('MVP loop (#12)', () => {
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
    const world = newGame();
    let killEvents = 0;
    let leakEvents = 0;
    for (let i = 0; i < TEN_MINUTES; i++) {
      step(world);
      killEvents += eventsOf(world, 'enemyKilled').length;
      leakEvents += eventsOf(world, 'enemyLeaked').length;
      const { tick, kills, leaks, lives } = selectHud(world);
      const alive = withAsset(world, 'enemy.grunt').length;
      expect(kills + leaks).toBeLessThanOrEqual(spawnedBy(tick));
      expect(kills + leaks + alive).toBe(spawnedBy(tick));
      expect(lives).toBe(STARTING_LIVES - leaks);
    }
    const { kills, leaks } = selectHud(world);
    expect({ kills, leaks }).toEqual({ kills: killEvents, leaks: leakEvents });
    expect(kills).toBeGreaterThan(0);
    expect(leaks).toBeGreaterThan(0);
  });

  it('gives identical serialize(world) for the same seed after 36,000 ticks', () => {
    const run = (): string => {
      const world = newGame();
      for (let i = 0; i < TEN_MINUTES; i++) step(world);
      expect(selectHud(world).tick).toBe(TEN_MINUTES);
      return serialize(world);
    };
    expect(run()).toBe(run());
  });
});

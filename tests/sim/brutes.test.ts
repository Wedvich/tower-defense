import { describe, expect, it } from 'vitest';
import { Enemy, Health, LeakCost } from '../../src/sim/components.ts';
import {
  BRUTE_SPAWN_EVERY,
  ENEMY_TYPES,
  PATH_WAYPOINTS,
  SPAWN_INTERVAL_TICKS,
  STARTING_LIVES,
  TICK_RATE,
  TOWER_DAMAGE,
  type EnemyType,
} from '../../src/sim/config.ts';
import { pathLength } from '../../src/sim/utils/path.ts';
import {
  createWorld,
  enqueueCommand,
  Renderable,
  selectEvents,
  selectHud,
  setupGame,
  Speed,
  step,
  type Entity,
  type GameEvent,
  type World,
} from '../../src/sim/index.ts';

// Brute scenarios from #183 (epic #180), seed 1. Every number comes from the enemy-type table and config, so tuning
// the brute keeps these passing; what they pin down is how the sim uses the table.
const SEED = 1;
const GRUNT = ENEMY_TYPES.grunt;
const BRUTE = ENEMY_TYPES.brute;
/** Where the PR measured a second tower stopping every leak (#182); it keeps the first brute in range until it dies. */
const SECOND_TOWER = { x: 9, y: 6 };

/** `BRUTE_SPAWN_EVERY`, checked to be a real mix: a brute every few spawns, not never (which would also hang the loops). */
function bruteEvery(): number {
  if (!Number.isInteger(BRUTE_SPAWN_EVERY) || BRUTE_SPAWN_EVERY < 2) throw new Error(`BRUTE_SPAWN_EVERY is ${BRUTE_SPAWN_EVERY}`);
  return BRUTE_SPAWN_EVERY;
}

function newGame(): World {
  const world = createWorld({ seed: SEED });
  setupGame(world);
  return world;
}

/** A new game with its tower removed, so every enemy walks the whole U and leaks. */
function newGameWithoutTower(): World {
  const world = newGame();
  const towers = [...world.query(Renderable)].filter(([, { assetId }]) => assetId === 'tower.basic');
  expect(towers).toHaveLength(1);
  for (const [tower] of towers) world.destroy(tower);
  return world;
}

/** The table row an enemy was drawn from, by its model. Costs come from here, not from the entity's own `LeakCost`. */
function typeOf(assetId: string): EnemyType {
  const type = Object.values(ENEMY_TYPES).find((row) => row.assetId === assetId);
  if (type === undefined) throw new Error(`no enemy type for ${assetId}`);
  return type;
}

/** The model of every live enemy, by entity. */
function enemyAssets(world: World): Map<Entity, string> {
  return new Map([...world.query(Enemy, Renderable)].map(([entity, , { assetId }]) => [entity, assetId]));
}

function eventsOf<T extends GameEvent['type']>(world: World, type: T): Extract<GameEvent, { type: T }>[] {
  return selectEvents(world).filter((event): event is Extract<GameEvent, { type: T }> => event.type === type);
}

describe('brutes (#182, #183)', () => {
  it('makes the brute tougher and costlier to leak than a grunt, at the grunt’s pace', () => {
    // Guards the table itself: a brute with the grunt's health or leak cost would let every check below pass vacuously.
    expect(BRUTE.assetId).toBe('enemy.brute');
    expect(BRUTE.health).toBeGreaterThan(GRUNT.health);
    expect(BRUTE.livesPerLeak).toBeGreaterThan(GRUNT.livesPerLeak);
    expect(BRUTE.tilesPerSecond).toBe(GRUNT.tilesPerSecond);
    // Several bolts, so "dies on exactly the right bolt" means something.
    expect(Math.ceil(BRUTE.health / TOWER_DAMAGE)).toBeGreaterThan(Math.ceil(GRUNT.health / TOWER_DAMAGE));
  });

  it('spawns a brute as exactly every BRUTE_SPAWN_EVERY-th enemy (the 8th, 16th, …), with its row’s stats', () => {
    const every = bruteEvery();
    const count = 3 * every;
    const world = newGameWithoutTower();
    type Spawned = { n: number; tick: number; assetId: string; health: unknown; tilesPerSecond: unknown; livesPerLeak: unknown };
    const spawned: Spawned[] = [];
    const seen = new Set<Entity>();
    while (spawned.length < count) {
      step(world);
      const { tick } = selectHud(world);
      for (const [entity, , { assetId }] of world.query(Enemy, Renderable)) {
        if (seen.has(entity)) continue;
        seen.add(entity);
        spawned.push({
          n: spawned.length + 1,
          tick,
          assetId,
          health: world.get(entity, Health),
          tilesPerSecond: world.get(entity, Speed)?.tilesPerSecond,
          livesPerLeak: world.get(entity, LeakCost)?.lives,
        });
      }
    }

    const expected = spawned.map(({ n }) => {
      const type = n % every === 0 ? BRUTE : GRUNT;
      return {
        n,
        tick: 1 + (n - 1) * SPAWN_INTERVAL_TICKS,
        assetId: type.assetId,
        health: { current: type.health, max: type.health },
        tilesPerSecond: type.tilesPerSecond,
        livesPerLeak: type.livesPerLeak,
      };
    });
    expect(spawned).toEqual(expected);
    expect(spawned.filter(({ assetId }) => assetId === BRUTE.assetId)).toHaveLength(3);
  });

  it('restarts the mix with a new world: its first brute is again the BRUTE_SPAWN_EVERY-th enemy', () => {
    const firstBruteTick = 1 + (bruteEvery() - 1) * SPAWN_INTERVAL_TICKS;
    for (const world of [newGameWithoutTower(), newGameWithoutTower()]) {
      for (let i = 0; i < firstBruteTick - 1; i++) step(world);
      expect([...enemyAssets(world).values()]).not.toContain(BRUTE.assetId);
      step(world);
      expect([...enemyAssets(world).values()].filter((assetId) => assetId === BRUTE.assetId)).toHaveLength(1);
    }
  });

  it('kills the first brute on exactly the bolt that takes its health to 0, and not one bolt sooner', () => {
    const world = newGame();
    enqueueCommand(world, { type: 'placeTower', ...SECOND_TOWER });
    let brute: Entity | undefined;
    const hits: { tick: number; damage: number; healthAfter: number | undefined }[] = [];
    let killed: Extract<GameEvent, { type: 'enemyKilled' }> | undefined;
    for (let i = 0; i < 36_000 && killed === undefined; i++) {
      step(world);
      brute ??= [...enemyAssets(world)].find(([, assetId]) => assetId === BRUTE.assetId)?.[0];
      if (brute === undefined) continue;
      const target = brute;
      for (const hit of eventsOf(world, 'enemyHit').filter((event) => event.entity === target)) {
        hits.push({ tick: hit.tick, damage: hit.damage, healthAfter: world.get(target, Health)?.current });
      }
      killed = eventsOf(world, 'enemyKilled').find((event) => event.entity === target);
      expect(eventsOf(world, 'enemyLeaked').map(({ entity }) => entity)).not.toContain(target);
    }
    if (brute === undefined || killed === undefined) throw new Error('the first brute was never killed');

    const bolts = Math.ceil(BRUTE.health / TOWER_DAMAGE);
    expect(hits).toHaveLength(bolts);
    // Alive with exactly the health left after each bolt but the last; gone on the tick of the last.
    expect(hits.slice(0, -1)).toEqual(
      Array.from({ length: bolts - 1 }, (_, i) => ({
        tick: expect.any(Number),
        damage: TOWER_DAMAGE,
        healthAfter: BRUTE.health - (i + 1) * TOWER_DAMAGE,
      })),
    );
    expect(hits.at(-1)).toEqual({ tick: killed.tick, damage: TOWER_DAMAGE, healthAfter: undefined });
    expect(world.exists(brute)).toBe(false);
  });

  it('costs a leaked brute its row’s lives and a leaked grunt 1, with lives going below zero', () => {
    const every = bruteEvery();
    const world = newGameWithoutTower();
    let assets = enemyAssets(world);
    let lives = selectHud(world).lives;
    const leaked: { assetId: string; cost: number }[] = [];
    // Long enough for the 4th brute to spawn and walk the whole U, with a few ticks for float drift.
    const ticks = 1 + (4 * every - 1) * SPAWN_INTERVAL_TICKS + Math.ceil((pathLength(PATH_WAYPOINTS) * TICK_RATE) / BRUTE.tilesPerSecond) + 10;
    for (let i = 0; i < ticks; i++) {
      step(world);
      const leaks = eventsOf(world, 'enemyLeaked');
      expect(leaks.length).toBeLessThanOrEqual(1);
      const hud = selectHud(world);
      for (const { entity } of leaks) leaked.push({ assetId: assets.get(entity) ?? 'unknown', cost: lives - hud.lives });
      if (leaks.length === 0) expect(hud.lives).toBe(lives);
      lives = hud.lives;
      assets = enemyAssets(world);
    }

    expect(leaked.length).toBeGreaterThanOrEqual(4 * every);
    for (const [i, { assetId, cost }] of leaked.entries()) {
      // Enemies leak in spawn order, as none are killed.
      expect(assetId).toBe((i + 1) % every === 0 ? BRUTE.assetId : GRUNT.assetId);
      expect(cost).toBe(typeOf(assetId).livesPerLeak);
    }
    expect(leaked.filter(({ assetId }) => assetId === BRUTE.assetId)).toHaveLength(4);
    expect(GRUNT.livesPerLeak).toBe(1);
    const { leaks } = selectHud(world);
    expect(leaks).toBe(leaked.length);
    expect(lives).toBe(STARTING_LIVES - leaked.reduce((sum, { cost }) => sum + cost, 0));
    expect(lives).toBeLessThan(0);
  });
});

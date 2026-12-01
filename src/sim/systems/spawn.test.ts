import { describe, expect, it } from 'vitest';
import { Bounty, Enemy, Facing, Health, LeakCost, PathProgress, Position, PreviousFacing, PreviousPosition, Renderable, Speed } from '../components.ts';
import { BRUTE_BAG_SIZE, BRUTES_PER_BAG, ENEMY_HEALTH, ENEMY_SPEED, LIVES_PER_LEAK, SPAWN_INTERVAL_TICKS, type EnemyTypeName } from '../config.ts';
import { selectHud } from '../selectors.ts';
import { setupGame } from '../setup.ts';
import type { Entity } from '../ecs/world.ts';
import { Spawner } from '../singletons.ts';
import { createWorld, step } from '../world.ts';
import { spawnType } from './spawn.ts';
import { stepN } from './testing.ts';

function enemyCount(world: ReturnType<typeof createWorld>): number {
  return [...world.query(Enemy)].length;
}

/** Alive, killed or leaked: the tower may already have removed some. */
function spawnedCount(world: ReturnType<typeof createWorld>): number {
  const { kills, leaks } = selectHud(world);
  return enemyCount(world) + kills + leaks;
}

describe('Spawn', () => {
  it('spawns a full enemy at the first waypoint on the first gameplay tick', () => {
    const world = createWorld({ seed: 1 });
    setupGame(world);
    expect(enemyCount(world)).toBe(0);

    step(world);

    const [entity] = [...world.query(Enemy)].map(([e]) => e);
    if (entity === undefined) throw new Error('no enemy spawned');
    expect(world.get(entity, Position)).toEqual({ x: 0, y: 2.5 });
    expect(world.get(entity, PreviousPosition)).toEqual({ x: 0, y: 2.5 });
    expect(world.get(entity, Facing)).toEqual({ angle: 0 });
    expect(world.get(entity, PreviousFacing)).toEqual({ angle: 0 });
    expect(world.get(entity, Health)).toEqual({ current: ENEMY_HEALTH, max: ENEMY_HEALTH });
    expect(world.get(entity, PathProgress)).toEqual({ distance: 0 });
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

  it('spawns once every interval after that', () => {
    const world = createWorld({ seed: 1 });
    setupGame(world);
    step(world);
    stepN(world, SPAWN_INTERVAL_TICKS - 1);
    expect(enemyCount(world)).toBe(1);
    step(world);
    expect(enemyCount(world)).toBe(2);
    stepN(world, SPAWN_INTERVAL_TICKS * 5);
    expect(spawnedCount(world)).toBe(7);
  });

  it('gives each spawn its type’s stats: 4-gold brutes and 1-gold grunts', () => {
    // No tower, so nothing dies; each spawn is inspected on its spawn tick, before any can leak.
    const world = createWorld({ seed: 1 });
    world.singleton(Spawner).nextSpawnTick = 1;
    const spawned: { entity: Entity; assetId: string; stats: unknown }[] = [];
    for (let n = 1; n <= 24; n++) {
      stepN(world, n === 1 ? 1 : SPAWN_INTERVAL_TICKS);
      const newest = [...world.query(Enemy, Renderable)].at(-1);
      if (newest === undefined) throw new Error(`spawn ${n} missing`);
      const [entity, , { assetId }] = newest;
      const stats = { health: world.get(entity, Health), speed: world.get(entity, Speed), leak: world.get(entity, LeakCost), bounty: world.get(entity, Bounty) };
      spawned.push({ entity, assetId, stats });
    }
    expect(new Set(spawned.map(({ entity }) => entity)).size).toBe(24);
    const expected = Array.from({ length: 24 }, (_, i) => `enemy.${spawnType(1, i + 1)}`);
    expect(spawned.map(({ assetId }) => assetId)).toEqual(expected);
    expect(expected.filter((assetId) => assetId === 'enemy.brute')).toHaveLength(3);

    const brute = { health: { current: 40, max: 40 }, speed: { tilesPerSecond: ENEMY_SPEED }, leak: { lives: 2 }, bounty: { gold: 4 } };
    const grunt = { health: { current: ENEMY_HEALTH, max: ENEMY_HEALTH }, speed: { tilesPerSecond: ENEMY_SPEED }, leak: { lives: LIVES_PER_LEAK }, bounty: { gold: 1 } };
    for (const { assetId, stats } of spawned) expect(stats).toEqual(assetId === 'enemy.brute' ? brute : grunt);
  });

  it('starts again in a new world with the same seed, so a restarted game spawns the same sequence', () => {
    function firstTypes(): string[] {
      const world = createWorld({ seed: 7 });
      world.singleton(Spawner).nextSpawnTick = 1;
      const types: string[] = [];
      for (let n = 1; n <= 16; n++) {
        stepN(world, n === 1 ? 1 : SPAWN_INTERVAL_TICKS);
        const newest = [...world.query(Enemy, Renderable)].at(-1);
        if (newest === undefined) throw new Error(`spawn ${n} missing`);
        types.push(newest[2].assetId);
      }
      return types;
    }
    expect(firstTypes()).toEqual(firstTypes());
    expect(firstTypes()).toEqual(Array.from({ length: 16 }, (_, i) => `enemy.${spawnType(7, i + 1)}`));
  });

  it('never spawns in a world without setupGame', () => {
    const empty = createWorld({ seed: 1 });
    stepN(empty, SPAWN_INTERVAL_TICKS * 3);
    expect(enemyCount(empty)).toBe(0);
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

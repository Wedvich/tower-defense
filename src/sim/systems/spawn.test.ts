import { describe, expect, it } from 'vitest';
import { Enemy, Facing, Health, PathProgress, Position, PreviousFacing, PreviousPosition, Renderable, Speed } from '../components.ts';
import { ENEMY_HEALTH, ENEMY_SPEED, SPAWN_INTERVAL_TICKS } from '../config.ts';
import { selectHud } from '../selectors.ts';
import { setupGame } from '../setup.ts';
import { Spawner } from '../singletons.ts';
import { createWorld, step } from '../world.ts';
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

  it('never spawns in a world without setupGame', () => {
    const empty = createWorld({ seed: 1 });
    stepN(empty, SPAWN_INTERVAL_TICKS * 3);
    expect(enemyCount(empty)).toBe(0);
  });
});

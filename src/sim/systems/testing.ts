/** Test helpers for system tests. Not part of the game; only imported by *.test.ts files. */
import { Enemy, Facing, Health, LeakCost, PathProgress, Pitch, Position, PreviousPosition, Projectile, Speed, Tower, TowerStats, type PitchData, type TowerData } from '../components.ts';
import type { Entity, World } from '../ecs/world.ts';
import { step } from '../world.ts';

/** A hit source that is no entity, for hits whose credit a test doesn't care about. Entity ids start at 1. */
export const NO_SOURCE: Entity = -1;

export function stepN(world: World, ticks: number): void {
  for (let i = 0; i < ticks; i++) step(world);
}

/** An enemy placed `distance` tiles along the path with the immediate API, bypassing the spawner. */
export function addEnemy(world: World, distance: number, tilesPerSecond: number, leakLives = 1): Entity {
  const entity = world.create();
  world.add(entity, Enemy, {});
  world.add(entity, Position, { x: 0, y: 0 });
  world.add(entity, PreviousPosition, { x: 0, y: 0 });
  world.add(entity, Facing, { angle: 0 });
  world.add(entity, Health, { current: 10, max: 10 });
  world.add(entity, PathProgress, { distance });
  world.add(entity, Speed, { tilesPerSecond });
  world.add(entity, LeakCost, { lives: leakLives });
  return entity;
}

/**
 * A tower at `(x, y)` with the immediate API; stats default to small round numbers that tests can reason about. Its
 * barrel starts level and tilts effectively instantly, like its turn; tilting tests pass their own `pitch`.
 */
export function addTower(world: World, x: number, y: number, stats: Partial<TowerData> = {}, pitch: Partial<PitchData> = {}): Entity {
  const entity = world.create();
  world.add(entity, Tower, {
    range: 2,
    damage: 4,
    fireIntervalTicks: 30,
    nextFireTick: 0,
    target: null,
    aim: null,
    // Effectively instant, so tests about other things need not wait for the turn; turning tests set their own.
    turnRadiansPerSecond: 1000,
    ...stats,
  });
  world.add(entity, TowerStats, { kills: 0, damageDealt: 0 });
  world.add(entity, Position, { x, y });
  world.add(entity, Facing, { angle: 0 });
  world.add(entity, Pitch, { angle: 0, radiansPerSecond: 1000, ...pitch });
  return entity;
}

export function projectiles(world: World): Entity[] {
  return [...world.query(Projectile)].map(([entity]) => entity);
}

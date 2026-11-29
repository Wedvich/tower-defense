/** Test helpers for system tests. Not part of the game; only imported by *.test.ts files. */
import { Enemy, Facing, Health, PathProgress, Position, PreviousPosition, Speed } from '../components.ts';
import type { Entity, World } from '../ecs/world.ts';
import { step } from '../world.ts';

export function stepN(world: World, ticks: number): void {
  for (let i = 0; i < ticks; i++) step(world);
}

/** An enemy placed `distance` tiles along the path with the immediate API, bypassing the spawner. */
export function addEnemy(world: World, distance: number, tilesPerSecond: number): Entity {
  const entity = world.create();
  world.add(entity, Enemy, {});
  world.add(entity, Position, { x: 0, y: 0 });
  world.add(entity, PreviousPosition, { x: 0, y: 0 });
  world.add(entity, Facing, { angle: 0 });
  world.add(entity, Health, { current: 10, max: 10 });
  world.add(entity, PathProgress, { distance });
  world.add(entity, Speed, { tilesPerSecond });
  return entity;
}

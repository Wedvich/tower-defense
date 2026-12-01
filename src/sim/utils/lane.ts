import type { Entity, WorldReader } from '../ecs/world.ts';
import { GameMap } from '../singletons.ts';
import type { PathGeometry } from './path.ts';

/**
 * The one lane enemies walk until the lanes step (#262 §11 step 7) adds `PathProgress.lane` and spreads spawns over the
 * live lanes. Only this module knows it; systems ask `spawnLane` and `enemyLane`.
 */
const ONLY_LANE = 0;

/** The lane `Spawn` puts its next enemy on, as an index into `GameMap.lanes`. */
export function spawnLane(_world: WorldReader): number {
  return ONLY_LANE;
}

/** The geometry of lane `lane`, in world tiles. Throws for a lane the map doesn't have. */
export function laneGeometry(world: WorldReader, lane: number): PathGeometry {
  const found = world.singleton(GameMap).lanes[lane];
  if (found === undefined) throw new Error(`laneGeometry: the map has no lane ${lane}`);
  return found.geometry;
}

/** The lane `enemy` walks. Every reader of an enemy's lane (movement, leaks, lead) goes through here. */
export function enemyLane(world: WorldReader, _enemy: Entity): PathGeometry {
  return laneGeometry(world, ONLY_LANE);
}

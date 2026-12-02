import type { WorldReader } from '../ecs/world.ts';
import type { GameMapData } from '../map/build.ts';
import { GameMap } from '../singletons.ts';
import { samplePath, type PathSample } from './path.ts';

/** A point on a lane, from `laneSample`. */
export interface LaneSample extends PathSample {
  /** The distance sampled, clamped to the lane: 0 at the spawn, the lane's walked length at the exit. */
  readonly distance: number;
  /** Whether the sample is at the lane's exit: the distance asked for was at least the lane's length. */
  readonly atExit: boolean;
}

/**
 * The point `distance` tiles along lane `lane` (an index into `GameMap.lanes`), clamped to its ends. The only place lane
 * geometry is sampled: the spawn point, movement, the exit and lead prediction all come through here, so swapping authored
 * lanes for pathfinding later stays inside it. Throws for a lane the map doesn't have.
 */
export function laneSample(world: WorldReader, lane: number, distance: number): LaneSample {
  const found = world.singleton(GameMap).lanes[lane];
  if (found === undefined) throw new Error(`laneSample: the map has no lane ${lane}`);
  const { length } = found.geometry;
  const clamped = Math.min(length, Math.max(0, distance));
  return { ...samplePath(found.geometry, clamped), distance: clamped, atExit: distance >= length };
}

/**
 * Whether lane `lane` spawns enemies. Until the `Regions` singleton exists (#262 §11 step 8) a lane is live when its
 * region is the start region; this is the one place that rule lives, for step 8 to replace with the unlock flags.
 */
function isLive(map: GameMapData, lane: number): boolean {
  return map.lanes[lane]?.region === map.start;
}

/** The live lanes, as indexes into `GameMap.lanes`, in lane-index order. */
export function liveLanes(world: WorldReader): number[] {
  const map = world.singleton(GameMap);
  return map.lanes.flatMap((_lane, index) => (isLive(map, index) ? [index] : []));
}

/**
 * The lane `Spawn` puts its `n`th enemy (counting from 1) on: the live lanes in turn, in lane-index order. No `Rng`, so a
 * new lane shifts no other roll. Throws when no lane is live.
 */
export function spawnLane(world: WorldReader, n: number): number {
  const live = liveLanes(world);
  const lane = live[(n - 1) % live.length];
  if (lane === undefined) throw new Error('spawnLane: no lane is live');
  return lane;
}

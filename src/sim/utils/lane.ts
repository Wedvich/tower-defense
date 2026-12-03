import type { WorldReader } from '../ecs/world.ts';
import { LANE_OPEN_EVERY_WAVES } from '../config.ts';
import { GameMap, Spawner } from '../singletons.ts';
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
 * How many of a map's `lanes` are live in wave `wave`: one, then one more every `LANE_OPEN_EVERY_WAVES` waves, up to all
 * of them. Wave 0, before the first spawn, counts as wave 1.
 */
export function liveLaneCount(lanes: number, wave: number): number {
  return Math.min(lanes, 1 + Math.floor((Math.max(1, wave) - 1) / LANE_OPEN_EVERY_WAVES));
}

/** The wave lane `lane` goes live in, the inverse of `liveLaneCount`: wave 1 for lane 0, then every `LANE_OPEN_EVERY_WAVES`. */
export function laneOpenWave(lane: number): number {
  return 1 + lane * LANE_OPEN_EVERY_WAVES;
}

/**
 * Whether lane `lane` spawns enemies: the one live-lane rule. Lanes open in `MapDef` order by `Spawner.wave`; whether
 * a region is unlocked plays no part.
 */
function isLive(world: WorldReader, lane: number): boolean {
  return lane < liveLaneCount(world.singleton(GameMap).lanes.length, world.singleton(Spawner).wave);
}

/** The live lanes, as indexes into `GameMap.lanes`, in lane-index order. */
export function liveLanes(world: WorldReader): number[] {
  return world.singleton(GameMap).lanes.flatMap((_lane, index) => (isLive(world, index) ? [index] : []));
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

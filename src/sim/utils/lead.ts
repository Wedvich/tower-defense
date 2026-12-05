import { PathProgress, Position, Speed } from '../components.ts';
import { DT, type Point } from '../config.ts';
import type { Entity, World } from '../ecs/world.ts';
import { hypot } from './detMath.ts';
import { laneSample, type LaneSample } from './lane.ts';

/**
 * Where a shot fired from `from` this tick, flying `shotTilesPerSecond`, meets `target`: the target's point on its own
 * lane when the shot gets there. A target that walks no lane is aimed at where it stands. Undefined without
 * a target position.
 */
export function leadPoint(world: World, from: Point, target: Entity, shotTilesPerSecond: number): Point | undefined {
  const position = world.get(target, Position);
  if (position === undefined) return undefined;
  const progress = world.get(target, PathProgress);
  const speed = world.get(target, Speed);
  if (progress === undefined || speed === undefined) return { x: position.x, y: position.y };
  return interceptOnPath(
    (distance) => laneSample(world, progress.lane, distance),
    from,
    progress.distance,
    speed.tilesPerSecond * DT,
    shotTilesPerSecond * DT,
  );
}

/** A path to intercept on, sampled `distance` tiles along it and clamped to its ends, like `laneSample`. */
export type PathSampler = (distance: number) => LaneSample;

/**
 * The path point of a walker `distance` tiles along it, stepping `walkerStep` tiles a tick, that a shot from `from`
 * stepping `shotStep` a tick reaches first. Both move from the next tick on, so it is the walker's point after the
 * fewest ticks `k` with that point within `k` shot steps of `from`. Walking the path (not a straight-line guess) keeps
 * it exact around corners. A walker that reaches the end waits there, so there is always an answer.
 */
export function interceptOnPath(
  sample: PathSampler,
  from: Point,
  distance: number,
  walkerStep: number,
  shotStep: number,
): Point {
  if (shotStep <= 0) throw new Error('interceptOnPath: the shot must move');
  // Sampling past the end clamps to it, so this is the path's length.
  const length = sample(Infinity).distance;
  const at = (ticks: number): Point => {
    const { x, y } = sample(Math.min(length, distance + walkerStep * ticks));
    return { x, y };
  };
  // From `settled` ticks on the walker stands still, so the shot reaches it by `last` at the latest.
  const settled = walkerStep > 0 ? Math.max(0, Math.ceil((length - distance) / walkerStep)) : 0;
  const rest = at(settled);
  const last = Math.max(1, settled, Math.ceil(hypot(rest.x - from.x, rest.y - from.y) / shotStep));
  // Each tick the walker gets at most `walkerStep` closer in a straight line (a path is never shorter than its chord)
  // and the shot reaches `shotStep` further, so while the walker is `span - reach` out of reach, the next
  // `(span - reach) / closing` ticks miss too and are skipped unsampled: a few samples a call, not one a tick (#533).
  // The margin keeps rounding from deciding a skip, so the point returned is the one a tick-by-tick walk finds.
  const closing = walkerStep + shotStep;
  for (let ticks = 1; ticks < last; ) {
    const point = at(ticks);
    const reach = shotStep * ticks;
    const span = hypot(point.x - from.x, point.y - from.y);
    if (span <= reach) return point;
    ticks += Math.max(1, Math.floor((span - reach - SKIP_MARGIN) / closing) + 1);
  }
  return at(last);
}

/** Tiles of slack in `interceptOnPath`'s skip, far above the sampling's rounding error (~1e-14 tiles). */
const SKIP_MARGIN = 1e-9;

import { Facing, PathProgress, Position, Speed } from '../components.ts';
import { DT } from '../config.ts';
import { defineSystem } from '../ecs/world.ts';
import { Path } from '../singletons.ts';
import { pathLength, samplePath } from '../utils/path.ts';

/** Advances path followers by their speed and places them on the path. Stops at the end; `Leak` removes them. */
export const PathMovement = defineSystem('PathMovement', (world) => {
  const { waypoints } = world.singleton(Path);
  const length = pathLength(waypoints);
  for (const [, progress, speed, position, facing] of world.query(PathProgress, Speed, Position, Facing)) {
    progress.distance = Math.min(length, progress.distance + speed.tilesPerSecond * DT);
    const sample = samplePath(waypoints, progress.distance);
    position.x = sample.x;
    position.y = sample.y;
    facing.angle = sample.angle;
  }
});

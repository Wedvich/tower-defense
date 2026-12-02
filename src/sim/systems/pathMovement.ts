import { Facing, PathProgress, Position, Speed } from '../components.ts';
import { DT } from '../config.ts';
import { defineSystem } from '../ecs/world.ts';
import { laneSample } from '../utils/lane.ts';

/** Advances lane walkers by their speed and places them on their own lane. Stops at the exit; `Leak` removes them. */
export const PathMovement = defineSystem('PathMovement', (world) => {
  for (const [, progress, speed, position, facing] of world.query(PathProgress, Speed, Position, Facing)) {
    const sample = laneSample(world, progress.lane, progress.distance + speed.tilesPerSecond * DT);
    progress.distance = sample.distance;
    position.x = sample.x;
    position.y = sample.y;
    facing.angle = sample.angle;
  }
});

import { Facing, PathProgress, Position, Speed } from '../components.ts';
import { DT } from '../config.ts';
import { defineSystem } from '../ecs/world.ts';
import { enemyLane } from '../utils/lane.ts';
import { samplePath } from '../utils/path.ts';

/** Advances lane walkers by their speed and places them on their lane. Stops at the end; `Leak` removes them. */
export const PathMovement = defineSystem('PathMovement', (world) => {
  for (const [entity, progress, speed, position, facing] of world.query(PathProgress, Speed, Position, Facing)) {
    const path = enemyLane(world, entity);
    progress.distance = Math.min(path.length, progress.distance + speed.tilesPerSecond * DT);
    const sample = samplePath(path, progress.distance);
    position.x = sample.x;
    position.y = sample.y;
    facing.angle = sample.angle;
  }
});

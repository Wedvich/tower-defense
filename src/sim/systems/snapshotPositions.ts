import { Position, PreviousPosition } from '../components.ts';
import { defineSystem } from '../ecs/world.ts';

/** Entities that want interpolation are spawned with both components. */
export const SnapshotPositions = defineSystem('SnapshotPositions', (world) => {
  for (const [, position, previous] of world.query(Position, PreviousPosition)) {
    previous.x = position.x;
    previous.y = position.y;
  }
});

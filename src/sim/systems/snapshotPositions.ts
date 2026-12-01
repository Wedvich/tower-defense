import { Facing, Pitch, Position, PreviousFacing, PreviousPitch, PreviousPosition } from '../components.ts';
import { defineSystem } from '../ecs/world.ts';

/** Entities that want interpolation are spawned with both components of a pair. */
export const SnapshotPositions = defineSystem('SnapshotPositions', (world) => {
  for (const [, position, previous] of world.query(Position, PreviousPosition)) {
    previous.x = position.x;
    previous.y = position.y;
  }
});

export const SnapshotFacings = defineSystem('SnapshotFacings', (world) => {
  for (const [, facing, previous] of world.query(Facing, PreviousFacing)) previous.angle = facing.angle;
});

export const SnapshotPitches = defineSystem('SnapshotPitches', (world) => {
  for (const [, pitch, previous] of world.query(Pitch, PreviousPitch)) previous.angle = pitch.angle;
});

/**
 * Every system, in the order it runs. Adding a system means adding it here
 * with a one-line reason for its position (ECS rule 6).
 */
import type { SystemDef } from '../ecs/world.ts';
import { AdvanceTime } from './advanceTime.ts';
import { ApplyCommands } from './applyCommands.ts';
import { ClearEvents } from './clearEvents.ts';
import { Leak } from './leak.ts';
import { PathMovement } from './pathMovement.ts';
import { SnapshotPositions } from './snapshotPositions.ts';
import { Spawn } from './spawn.ts';

/** Run on every step, even while paused, so the player can unpause (and later build while paused). */
export const ALWAYS_SYSTEMS: readonly SystemDef[] = [
  ClearEvents, // first: events from here on belong to this step, including ones commands emit
  ApplyCommands, // before gameplay, so a command takes effect in the tick after it was enqueued
];

/** Run only while not paused, after ALWAYS_SYSTEMS. */
export const GAMEPLAY_SYSTEMS: readonly SystemDef[] = [
  AdvanceTime, // first gameplay system: everything after sees this tick's number
  SnapshotPositions, // before anything moves, so PreviousPosition is last tick's Position
  Spawn, // new enemies appear (end of tick) at the path start; they start moving next tick
  PathMovement, // movement after the snapshot, so render interpolates this tick's step
  Leak, // last: only enemies that survived this tick's damage and reached the end leak
];

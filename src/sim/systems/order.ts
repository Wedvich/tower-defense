/**
 * Every system, in the order it runs. Adding a system means adding it here
 * with a one-line reason for its position (ECS rule 6).
 */
import type { SystemDef } from '../ecs/world.ts';
import { AdvanceTime } from './advanceTime.ts';
import { ApplyCommands } from './applyCommands.ts';
import { ApplyDamage } from './applyDamage.ts';
import { ClearEvents } from './clearEvents.ts';
import { Death } from './death.ts';
import { Extraction } from './extraction.ts';
import { Landing } from './landing.ts';
import { Leak } from './leak.ts';
import { PathMovement } from './pathMovement.ts';
import { ProjectileMovement } from './projectileMovement.ts';
import { SnapshotFacings, SnapshotPitches, SnapshotPositions } from './snapshotPositions.ts';
import { Spawn } from './spawn.ts';
import { StatusEffects } from './statusEffects.ts';
import { Targeting } from './targeting.ts';
import { TowerFire } from './towerFire.ts';

/** Run on every step, even while paused, so the player can unpause (and later build while paused). */
export const ALWAYS_SYSTEMS: readonly SystemDef[] = [
  ClearEvents, // first: events from here on belong to this step, including ones commands emit
  ApplyCommands, // before gameplay, so a command takes effect in the tick after it was enqueued
];

/** Run only while not paused, after ALWAYS_SYSTEMS. */
export const GAMEPLAY_SYSTEMS: readonly SystemDef[] = [
  AdvanceTime, // first gameplay system: everything after sees this tick's number
  SnapshotPositions, // before anything moves, so PreviousPosition is last tick's Position
  SnapshotFacings, // before Targeting turns towers, so PreviousFacing is last tick's Facing
  SnapshotPitches, // before Targeting tilts barrels, so PreviousPitch is last tick's Pitch
  Landing, // before Targeting; the removal is deferred, so a tower targets from the tick after it lands
  Extraction, // after AdvanceTime, so a payout lands on its tick; independent of combat, so before it
  Spawn, // new enemies appear (end of tick) at the path start; they start moving next tick
  PathMovement, // movement after the snapshot, so render interpolates this tick's step
  Targeting, // after movement, so towers lead enemies from where they are this tick
  TowerFire, // after targeting, so a tower fires at the target it just chose
  ProjectileMovement, // after enemies moved, so a landing shot checks where its target is this tick; records hits
  ApplyDamage, // right after hits are recorded, so damage lands in the tick the projectile arrives
  StatusEffects, // after ApplyDamage, so this tick's hits land first; before Death, so a status that hurts kills this tick
  Death, // after damage, so an enemy dies in the tick its health runs out
  Leak, // last: only enemies that survived this tick's damage and reached the end leak
];

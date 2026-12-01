/**
 * Public API of the simulation.
 *
 * Render, UI and main may import only from this file. Everything else in
 * src/sim is internal. Owner: gameplay dev. See docs/ARCHITECTURE.md.
 */
export type { Entity, World, WorldReader } from './ecs/world.ts';
export { createWorld, serialize, step, type CreateWorldOptions } from './world.ts';
export { setupGame } from './setup.ts';
export { DT, GAME_SPEEDS, MAP_HEIGHT, MAP_WIDTH, TICK_RATE, TOWER_AIM_TOLERANCE, TOWER_DROP_HEIGHT, TOWER_TURN_RATE, type GameSpeed, type Point } from './config.ts';
export { Facing, Health, Landing, PathProgress, Position, PreviousFacing, PreviousPosition, Projectile, Renderable, Selectable, Speed, Tower } from './components.ts';
export type { LandingData, PathProgressData, ProjectileData, SpeedData } from './components.ts';
export { lerpAngle } from './utils/angle.ts';
export { enqueueCommand, type Command } from './commands.ts';
export type { GameEvent } from './events.ts';
export {
  selectBuild,
  selectClock,
  selectEvents,
  selectHud,
  selectPath,
  selectPlacement,
  selectSelection,
  type BuildView,
  type Clock,
  type Hud,
  type PathView,
  type SelectionView,
} from './selectors.ts';
export type { PlacementCheck } from './utils/placement.ts';

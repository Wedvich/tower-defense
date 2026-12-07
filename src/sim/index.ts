/**
 * Public API of the simulation.
 *
 * Render, UI and main may import only from this file. Everything else in
 * src/sim is internal. Owner: gameplay dev. See docs/ARCHITECTURE.md.
 */
export type { Entity, World, WorldReader } from './ecs/world.ts';
export { createWorld, serialize, step, type CreateWorldOptions } from './world.ts';
export { setupGame } from './setup.ts';
export {
  BARREL_LENGTH,
  BARREL_PITCH_MAX,
  BARREL_PITCH_MIN,
  BARREL_PIVOT_OFFSET,
  BOLT_ARC_APEX_RATIO,
  CRATER_SIZE,
  DT,
  GAME_SPEEDS,
  HIT_HEIGHT,
  MUZZLE_HEIGHT,
  TICK_RATE,
  TOWER_AIM_TOLERANCE,
  TOWER_DROP_HEIGHT,
  TOWER_PITCH_RATE,
  TOWER_PITCH_TOLERANCE,
  TOWER_TURN_RATE,
  type EnemyTypeName,
  type GameSpeed,
  type Point,
  type ResourceType,
  type TargetRule,
  type TowerTierId,
  type TowerTypeName,
} from './config.ts';
export { Armour, Deposit, Enemy, Extractor, Facing, Health, Landing, PathProgress, Pitch, Position, PreviousFacing, PreviousPitch, PreviousPosition, Projectile, Renderable, Selectable, Speed, StatusEffects, Tower } from './components.ts';
export type { ArmourData, HitStatus, LandingData, PathProgressData, ProjectileData, SpeedData, StatusKind, TimedEffect } from './components.ts';
export { isActive } from './utils/status.ts';
export { lerpAngle } from './utils/angle.ts';
export { arcHeight, arcSlope, launchPitch, muzzleTip } from './utils/launch.ts';
export { enqueueCommand, type Command, type PlaceMineCommand } from './commands.ts';
export type { GameEvent, ResourceProducedEvent } from './events.ts';
export type { LaneOpenedEvent, RegionUnlockedEvent, TowerUpgradedEvent, WaveStartedEvent } from './events.ts';
export {
  selectBuild,
  selectBuildSites,
  selectClock,
  selectEvents,
  selectHud,
  selectMap,
  selectMinimapDots,
  selectPlacement,
  selectRegions,
  MINIMAP_DOT_KINDS,
  selectSelection,
  selectVolcano,
  type BuildView,
  type DepositView,
  type EnemyView,
  type Clock,
  type GoldView,
  type Hud,
  type MineView,
  type LaneView,
  type MapView,
  type MinimapDotKind,
  type RegionStateView,
  type RegionView,
  type SelectionView,
  type TowerStatsView,
  type UpgradeView,
  type VolcanoView,
  type WaveView,
} from './selectors.ts';
export type { BuildKind, PlacementCheck } from './utils/placement.ts';
export type { MapRegion } from './map/build.ts';
export type { TerrainKind } from './map/types.ts';
export { extractorAt } from './utils/mine.ts';
export { inFog, type Cost } from './utils/regions.ts';
export { isSelectable } from './utils/selection.ts';
export type { UpgradeCheck, UpgradeRefusal } from './utils/tower.ts';

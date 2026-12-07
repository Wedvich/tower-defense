import type { EnemyTypeName, ResourceType, TargetRule, TowerTierId } from './config.ts';
import { defineComponent, type Entity } from './ecs/world.ts';

/** Ground position in tiles. +x east, +y south. */
export type PositionData = { x: number; y: number };
export const Position = defineComponent<PositionData>('Position');

/** Position at the end of the previous tick; render interpolates from here to Position. */
export const PreviousPosition = defineComponent<PositionData>('PreviousPosition');

/** The only thing the simulation knows about visuals: which model to draw. */
export type RenderableData = { assetId: string };
export const Renderable = defineComponent<RenderableData>('Renderable');

/** Tag: the player can select the entity. Towers and enemies get it; another kind becomes selectable by adding it. */
export const Selectable = defineComponent<Record<string, never>>('Selectable');

/** Tag: the tower `setupGame` places, so the UI can tell it from towers the player builds (#596). */
export const Starter = defineComponent<Record<string, never>>('Starter');

/**
 * A placed tower dropping into place. `elapsedTicks` counts gameplay ticks since the landing started; 0 means pending
 * (placed, landing not started, still cancellable). The `Landing` system removes it once `elapsedTicks > durationTicks`.
 */
export type LandingData = { elapsedTicks: number; durationTicks: number };
export const Landing = defineComponent<LandingData>('Landing');

/** Meter fill the enemy adds when it reaches the end of the path; `Spawn` copies it from the enemy's type. */
export type LeakCostData = { fill: number };
export const LeakCost = defineComponent<LeakCostData>('LeakCost');

/**
 * The enemy's body seen from above: a circle of `radius` tiles around its Position, copied from its type's `hitRadius`.
 * A bolt hits its target where it first touches this circle; a target without it is a point.
 */
export type BodyData = { radius: number };
export const Body = defineComponent<BodyData>('Body');

/** Gold an enemy's kill pays. An enemy without it still dies and pays nothing. */
export type BountyData = { gold: number };
export const Bounty = defineComponent<BountyData>('Bounty');

/** The entity is an enemy of `type`; the selection panel names it. */
export type EnemyData = { type: EnemyTypeName };
export const Enemy = defineComponent<EnemyData>('Enemy');

export type HealthData = { current: number; max: number };
export const Health = defineComponent<HealthData>('Health');

/**
 * Armour left, used before health (see `docs/architecture/sim.md`, "Armour"). Only enemies that spawn with armour have
 * it; only `applyDamage` writes a hit into it.
 */
export type ArmourData = { current: number; max: number };
export const Armour = defineComponent<ArmourData>('Armour');

/**
 * A status that lasts until a tick: active while `Time.tick < untilTick` (`isActive`). `strength` means what its kind
 * needs: for corrosion, the armour worn away a second.
 */
export type TimedEffect = { untilTick: number; strength: number };

/**
 * Every status an enemy can carry, a slot per kind (see `docs/architecture/sim.md`, "Status effects"). On every enemy
 * from spawn; a status starting or ending writes its slot in place, never adds or removes a component. Only
 * `applyStatus` starts or refreshes a slot.
 */
export type StatusEffectsData = { corroded: TimedEffect };
export const StatusEffects = defineComponent<StatusEffectsData>('StatusEffects');

/** A status kind: a slot of `StatusEffects`. */
export type StatusKind = keyof StatusEffectsData;

/** The status a tier's hits apply: `status` for `ticks` ticks at `strength` (see `TimedEffect`). */
export type HitStatus = { readonly status: StatusKind; readonly ticks: number; readonly strength: number };

/** Heading in radians: 0 faces +x, increasing clockwise seen from above (towards +y). */
export type FacingData = { angle: number };
export const Facing = defineComponent<FacingData>('Facing');

/** Facing at the end of the previous tick; render interpolates from here to Facing, the short way round. */
export const PreviousFacing = defineComponent<FacingData>('PreviousFacing');

/**
 * A lane walker's place: `lane` is the lane it walks, an index into `GameMap.lanes` set at spawn and never changed;
 * `distance` is tiles travelled along it from its spawn.
 */
export type PathProgressData = { readonly lane: number; distance: number };
export const PathProgress = defineComponent<PathProgressData>('PathProgress');

/**
 * A tower's barrel tilt in radians, positive nose up, and how fast it tilts. `Targeting` tilts it towards the launch
 * pitch for the tower's aim (`launchPitch`) and holds it with no aim; `TowerFire` fires only once it is there. A tower
 * without one has a fixed barrel and fires on its heading alone.
 */
export type PitchData = { angle: number; radiansPerSecond: number };
export const Pitch = defineComponent<PitchData>('Pitch');

/** Pitch angle at the end of the previous tick; render interpolates from here to Pitch. */
export type PreviousPitchData = { angle: number };
export const PreviousPitch = defineComponent<PreviousPitchData>('PreviousPitch');

/** Movement speed in tiles per second. */
export type SpeedData = { tilesPerSecond: number };
export const Speed = defineComponent<SpeedData>('Speed');

/**
 * A tower's stats and firing state. `tier` is its row in `TOWER_TIERS`; `range`, `damage`, `onHit`,
 * `fireIntervalTicks`, `targeting` and `projectileAssetId` are that tier's `tierStats`, copied on so systems read the component, never the table. `target` is the enemy it aims at; `nextFireTick` the first tick it may fire again.
 * `turnRadiansPerSecond` caps how fast its Facing turns towards `aim`: where a shot fired this tick would meet the
 * target (`leadPoint`), or null without a target.
 */
export type TowerData = {
  tier: TowerTierId;
  range: number;
  damage: number;
  onHit: HitStatus | null;
  fireIntervalTicks: number;
  targeting: TargetRule;
  projectileAssetId: string;
  turnRadiansPerSecond: number;
  nextFireTick: number;
  target: Entity | null;
  aim: PositionData | null;
};
export const Tower = defineComponent<TowerData>('Tower');

/**
 * What a tower has done, for the player to read; nothing reads it back into combat. `damageDealt` is armour and health
 * actually removed (overkill excluded); `kills` counts enemies its hit took from above zero health to zero or below.
 */
export type TowerStatsData = { kills: number; damageDealt: number };
export const TowerStats = defineComponent<TowerStatsData>('TowerStats');

/**
 * A ballistic shot. It flies straight from `launchX`/`launchY` (its tower's Position) to `landX`/`landY`, where its
 * target was due to be when it arrives, and never changes course. It hits `target` where it first touches the target's
 * `Body` and stops there; one that reaches its landing point without touching it misses.
 * `source` is the tower that fired it; the renderer launches it from that tower's muzzle. It may be gone.
 * `launchAngle` is the tower's Facing and `launchTick` the tick it fired on: the tower may turn to a new target from the
 * next tick, so the renderer needs them to launch a bolt it first draws ticks later (at ×2 and ×4) along the heading
 * it was fired at. `launchPitch` is the barrel's Pitch on that tick (the launch pitch for the aim, within
 * TOWER_PITCH_TOLERANCE), for the same reason.
 */
export type ProjectileData = {
  source: Entity;
  target: Entity;
  damage: number;
  onHit: HitStatus | null;
  tilesPerSecond: number;
  launchX: number;
  launchY: number;
  landX: number;
  landY: number;
  launchAngle: number;
  launchPitch: number;
  launchTick: number;
};
export const Projectile = defineComponent<ProjectileData>('Projectile');

/** A resource deposit on its tile. An extractor built on it produces `resource`; it never runs out. */
export type DepositData = { resource: ResourceType };
export const Deposit = defineComponent<DepositData>('Deposit');

/**
 * A building on a deposit that adds `amount` of `resource` every `intervalTicks` gameplay ticks. `nextPayoutTick` is
 * the tick of its next payout; `Extraction` moves it on one interval per payout.
 */
export type ExtractorData = { resource: ResourceType; amount: number; intervalTicks: number; nextPayoutTick: number };
export const Extractor = defineComponent<ExtractorData>('Extractor');

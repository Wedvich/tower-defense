import type { ResourceType, TowerTier, TowerTierId } from './config.ts';
import type { Entity } from './ecs/world.ts';

/**
 * Things that happened during a step. Cleared at the start of the next step, so
 * consumers must read them after every step. Events from `ApplyCommands` carry
 * `Time.tick` as it was when the command applied (the tick before that step's
 * `AdvanceTime`); gameplay events carry the tick their step advanced to.
 */
export type GameEvent =
  | { type: 'pauseChanged'; paused: boolean; tick: number }
  | { type: 'speedChanged'; speed: number; tick: number }
  /**
   * `x, y`: the exit of the enemy's lane, where it left the map. `assetId`: its `Renderable`, for the hop. `fill`: what
   * it added to the volcano's meter. It is gone by the time consumers see this.
   */
  | { type: 'enemyLeaked'; entity: Entity; x: number; y: number; assetId: string; fill: number; tick: number }
  /**
   * The volcano erupted. `eruption`: its count, 1 for the first; `threshold`: the fill it needed. `x, y`: the crater's
   * centre, or the leak's exit on a map without a crater.
   */
  | { type: 'volcanoErupted'; eruption: number; threshold: number; x: number; y: number; tick: number }
  /**
   * A bolt hit the enemy. `x, y`: where the bolt first touched its body (`Body`), on the body's edge seen from above,
   * not its centre; `height`: the bolt's height there, on the arc render draws it on (`arcHeight`). `assetId`: the
   * target's `Renderable`, read while it is still in the world, so the killing hit carries it too; `''` for a target
   * without one. `damage`: the health it removed; `armourDamage`: the armour it removed, 0 on an enemy without armour
   * (see `docs/architecture/sim.md`, "Armour"). `corroded`: true when the hit started or refreshed corrosion (see
   * "Status effects").
   */
  | {
      type: 'enemyHit';
      entity: Entity;
      x: number;
      y: number;
      height: number;
      assetId: string;
      damage: number;
      armourDamage: number;
      corroded: boolean;
      tick: number;
    }
  /** A hit emptied the enemy's armour; fires once per enemy. `x, y`: the enemy's Position. */
  | { type: 'armourBroken'; entity: Entity; x: number; y: number; tick: number }
  /** `x, y`: where the enemy died; it is gone by the time consumers see this. `bounty`: the gold the kill paid, 0 for none. */
  | { type: 'enemyKilled'; entity: Entity; x: number; y: number; bounty: number; tick: number }
  /**
   * A projectile reached its landing point without touching its target's body: the target was destroyed on an earlier
   * tick or wasn't on its path. A bolt that touches a target killed earlier in the same tick is an `enemyHit`, not
   * this. Every projectile that ends emits exactly one of the two. `x, y`: its landing point; `heading`: its `launchAngle`; `speed`: its `tilesPerSecond`. It is gone by the time consumers see this.
   */
  | {
      type: 'projectileMissed';
      entity: Entity;
      x: number;
      y: number;
      heading: number;
      speed: number;
      tick: number;
    }
  /**
   * A tower fired a projectile this tick. `x, y`: the tower's Position; `angle`, `pitch`: the launch yaw and barrel
   * pitch, the projectile's `launchAngle` and `launchPitch`. Render recoils the barrel from `tick`; the muzzle puff
   * plays on it. One per projectile spawned.
   */
  | { type: 'towerFired'; entity: Entity; x: number; y: number; angle: number; pitch: number; tick: number }
  /** `x, y`: the tower's Position. It is Selectable, and can target, from the next step. */
  | { type: 'towerLanded'; entity: Entity; x: number; y: number; tick: number }
  /** An extractor added `amount` of `resource` to the player's stock this tick. `x, y`: its Position. */
  | { type: 'resourceProduced'; entity: Entity; resource: ResourceType; amount: number; x: number; y: number; tick: number }
  /** Wave `wave` started this tick, with its first spawn; `size`: how many enemies it spawns in all. */
  | { type: 'waveStarted'; wave: number; size: number; tick: number }
  /**
   * The player called wave `wave` early: it starts next tick. `gold`: what the call paid, 0 for none (#570). Only an
   * accepted `callWave` emits this.
   */
  | { type: 'waveCalled'; wave: number; gold: number; tick: number }
  /** Lane `lane` went live with the wave that started this tick, before its first spawn. `x, y`: the lane's spawn point. */
  | { type: 'laneOpened'; lane: number; x: number; y: number; tick: number }
  /** The player unlocked `region`, an index into `GameMap.regions`, and paid for it. */
  | { type: 'regionUnlocked'; region: number; tick: number }
  /**
   * The player upgraded tower `entity` to `tier`, at once, paused or not, and paid for it. `level`: that tier's level;
   * `assetId`: its model, already on `Renderable`. `x, y`: the tower's tile centre.
   */
  | { type: 'towerUpgraded'; entity: Entity; tier: TowerTierId; level: TowerTier['level']; assetId: string; x: number; y: number; tick: number };

export type ResourceProducedEvent = Extract<GameEvent, { type: 'resourceProduced' }>;

export type WaveStartedEvent = Extract<GameEvent, { type: 'waveStarted' }>;

export type LaneOpenedEvent = Extract<GameEvent, { type: 'laneOpened' }>;

export type RegionUnlockedEvent = Extract<GameEvent, { type: 'regionUnlocked' }>;

export type TowerUpgradedEvent = Extract<GameEvent, { type: 'towerUpgraded' }>;

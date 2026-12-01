import type { ResourceType } from './config.ts';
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
  | { type: 'enemyLeaked'; entity: Entity; tick: number }
  /** `x, y`: where the enemy was when hit. */
  | { type: 'enemyHit'; entity: Entity; x: number; y: number; damage: number; tick: number }
  /** `x, y`: where the enemy died; it is gone by the time consumers see this. `bounty`: the gold the kill paid, 0 for none. */
  | { type: 'enemyKilled'; entity: Entity; x: number; y: number; bounty: number; tick: number }
  /**
   * A projectile landed without hitting: its target was destroyed on an earlier tick or is out of
   * `PROJECTILE_HIT_RADIUS`. A bolt that lands on a target killed earlier in the same tick is an `enemyHit`, not this.
   * Every landed projectile emits exactly one of the two. `x, y`: its landing point; `heading`: its `launchAngle`; `speed`: its `tilesPerSecond`. It is gone by the time consumers see this.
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
  | { type: 'resourceProduced'; entity: Entity; resource: ResourceType; amount: number; x: number; y: number; tick: number };

export type ResourceProducedEvent = Extract<GameEvent, { type: 'resourceProduced' }>;

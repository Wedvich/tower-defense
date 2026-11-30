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
  /** `x, y`: where the enemy died; it is gone by the time consumers see this. */
  | { type: 'enemyKilled'; entity: Entity; x: number; y: number; tick: number }
  /**
   * A projectile landed without recording a hit: its target was gone or out of `PROJECTILE_HIT_RADIUS`. `x, y`: its
   * landing point; `heading`: its `launchAngle`; `speed`: its `tilesPerSecond`. It is gone by the time consumers see this.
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
  /** `x, y`: the tower's Position. It is Selectable, and can target, from the next step. */
  | { type: 'towerLanded'; entity: Entity; x: number; y: number; tick: number };

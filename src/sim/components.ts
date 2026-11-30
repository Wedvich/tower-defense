import { defineComponent, type Entity } from './ecs/world.ts';

/** Ground position in tiles. +x east, +y south. */
export type PositionData = { x: number; y: number };
export const Position = defineComponent<PositionData>('Position');

/** Position at the end of the previous tick; render interpolates from here to Position. */
export const PreviousPosition = defineComponent<PositionData>('PreviousPosition');

/** The only thing the simulation knows about visuals: which model to draw. */
export type RenderableData = { assetId: string };
export const Renderable = defineComponent<RenderableData>('Renderable');

/** Tag: the entity is an enemy. */
export const Enemy = defineComponent<Record<string, never>>('Enemy');

export type HealthData = { current: number; max: number };
export const Health = defineComponent<HealthData>('Health');

/** Heading in radians: 0 faces +x, increasing clockwise seen from above (towards +y). */
export type FacingData = { angle: number };
export const Facing = defineComponent<FacingData>('Facing');

/** Facing at the end of the previous tick; render interpolates from here to Facing, the short way round. */
export const PreviousFacing = defineComponent<FacingData>('PreviousFacing');

/** Tiles travelled along the Path from its first waypoint. */
export type PathProgressData = { distance: number };
export const PathProgress = defineComponent<PathProgressData>('PathProgress');

/** Movement speed in tiles per second. */
export type SpeedData = { tilesPerSecond: number };
export const Speed = defineComponent<SpeedData>('Speed');

/**
 * A tower's stats and firing state. `target` is the enemy it aims at; `nextFireTick` the first tick it may fire again.
 * `turnRadiansPerSecond` caps how fast its Facing turns towards the target.
 */
export type TowerData = {
  range: number;
  damage: number;
  fireIntervalTicks: number;
  turnRadiansPerSecond: number;
  nextFireTick: number;
  target: Entity | null;
};
export const Tower = defineComponent<TowerData>('Tower');

/**
 * A homing projectile. `lastX`/`lastY` is where the target was last seen, so the projectile
 * can finish its flight there (and do nothing) once the target is gone. `source` is the tower that fired it;
 * the renderer launches it from that tower's muzzle. It may be gone.
 */
export type ProjectileData = {
  source: Entity;
  target: Entity;
  damage: number;
  tilesPerSecond: number;
  lastX: number;
  lastY: number;
};
export const Projectile = defineComponent<ProjectileData>('Projectile');

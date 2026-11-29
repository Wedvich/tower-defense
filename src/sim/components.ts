import { defineComponent } from './ecs/world.ts';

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

/** Tiles travelled along the Path from its first waypoint. */
export type PathProgressData = { distance: number };
export const PathProgress = defineComponent<PathProgressData>('PathProgress');

/** Movement speed in tiles per second. */
export type SpeedData = { tilesPerSecond: number };
export const Speed = defineComponent<SpeedData>('Speed');

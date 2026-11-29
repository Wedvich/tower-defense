import { defineComponent } from './ecs/world.ts';

/** Ground position in tiles. +x east, +y south. */
export type PositionData = { x: number; y: number };
export const Position = defineComponent<PositionData>('Position');

/** Position at the end of the previous tick; render interpolates from here to Position. */
export const PreviousPosition = defineComponent<PositionData>('PreviousPosition');

/** The only thing the simulation knows about visuals: which model to draw. */
export type RenderableData = { assetId: string };
export const Renderable = defineComponent<RenderableData>('Renderable');

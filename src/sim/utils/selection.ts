import { Position, Selectable } from '../components.ts';
import type { Entity, WorldReader } from '../ecs/world.ts';
import { inFog } from './regions.ts';

/**
 * Whether the player can select `entity`: it has `Selectable` and isn't in the fog. `select` accepts exactly these, and
 * render's `pickAt` returns only these, so hover and click agree with the sim.
 */
export function isSelectable(world: WorldReader, entity: Entity): boolean {
  if (!world.has(entity, Selectable)) return false;
  const position = world.get(entity, Position);
  return position === undefined || !inFog(world, position);
}

import { defineSystem } from '../ecs/world.ts';
import { PendingHits } from '../singletons.ts';
import { applyDamage } from '../utils/damage.ts';

/** Applies this tick's recorded hits in the order they were recorded, then clears them. */
export const ApplyDamage = defineSystem('ApplyDamage', (world) => {
  const hits = world.singleton(PendingHits);
  for (const hit of hits.list) applyDamage(world, hit);
  hits.list.length = 0;
});

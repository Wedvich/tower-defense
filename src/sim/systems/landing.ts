import { Landing as LandingComponent, Position, Selectable } from '../components.ts';
import { defineSystem } from '../ecs/world.ts';
import { Time } from '../singletons.ts';
import { emitEvent } from '../utils/events.ts';

/**
 * Advances each placed tower's landing by one tick. Once `elapsedTicks > durationTicks` the tower has touched down:
 * it loses `Landing`, gains `Selectable` and emits `towerLanded`. Render draws the drop from
 * `(elapsedTicks - 1 + alpha) / durationTicks`, so the component outlives touchdown by one tick and the drop has no pop.
 */
export const Landing = defineSystem('Landing', (world) => {
  const { tick } = world.singleton(Time);
  for (const [entity, landing, position] of world.query(LandingComponent, Position)) {
    landing.elapsedTicks += 1;
    if (landing.elapsedTicks <= landing.durationTicks) continue;
    world.deferred.remove(entity, LandingComponent);
    world.deferred.add(entity, Selectable, {});
    emitEvent(world, { type: 'towerLanded', entity, x: position.x, y: position.y, tick });
  }
});

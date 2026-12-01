import { Enemy, LeakCost, PathProgress } from '../components.ts';
import { defineSystem } from '../ecs/world.ts';
import { GameState, Path, Time } from '../singletons.ts';
import { isDead } from '../utils/damage.ts';
import { emitEvent } from '../utils/events.ts';

/** Enemies at the end of the path cost their `LeakCost` in lives and are destroyed. Lives may go below zero. */
export const Leak = defineSystem('Leak', (world) => {
  const { length } = world.singleton(Path);
  const state = world.singleton(GameState);
  const { tick } = world.singleton(Time);
  for (const [entity, , progress, cost] of world.query(Enemy, PathProgress, LeakCost)) {
    // Destruction is deferred, so an enemy `Death` killed this tick is still here; it already counted as a kill.
    if (progress.distance < length || isDead(world, entity)) continue;
    state.lives -= cost.lives;
    state.leaks += 1;
    emitEvent(world, { type: 'enemyLeaked', entity, tick });
    world.deferred.destroy(entity);
  }
});

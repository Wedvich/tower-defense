import { Enemy, LeakCost, PathProgress } from '../components.ts';
import { defineSystem } from '../ecs/world.ts';
import { GameState, Time } from '../singletons.ts';
import { isDead } from '../utils/damage.ts';
import { emitEvent } from '../utils/events.ts';
import { laneSample } from '../utils/lane.ts';

/** Enemies at the exit of their own lane cost their `LeakCost` in lives and are destroyed. Lives may go below zero. */
export const Leak = defineSystem('Leak', (world) => {
  const state = world.singleton(GameState);
  const { tick } = world.singleton(Time);
  for (const [entity, , progress, cost] of world.query(Enemy, PathProgress, LeakCost)) {
    // Destruction is deferred, so an enemy `Death` killed this tick is still here; it already counted as a kill.
    const exit = laneSample(world, progress.lane, progress.distance);
    if (!exit.atExit || isDead(world, entity)) continue;
    state.lives -= cost.lives;
    state.leaks += 1;
    emitEvent(world, { type: 'enemyLeaked', entity, x: exit.x, y: exit.y, tick });
    world.deferred.destroy(entity);
  }
});

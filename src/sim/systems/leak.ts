import { Enemy, PathProgress } from '../components.ts';
import { LIVES_PER_LEAK } from '../config.ts';
import { defineSystem } from '../ecs/world.ts';
import { GameState, Path, Time } from '../singletons.ts';
import { emitEvent } from '../utils/events.ts';
import { pathLength } from '../utils/path.ts';

/** Enemies at the end of the path cost lives and are destroyed. Lives may go below zero. */
export const Leak = defineSystem('Leak', (world) => {
  const length = pathLength(world.singleton(Path).waypoints);
  const state = world.singleton(GameState);
  const { tick } = world.singleton(Time);
  for (const [entity, , progress] of world.query(Enemy, PathProgress)) {
    if (progress.distance < length) continue;
    state.lives -= LIVES_PER_LEAK;
    state.leaks += 1;
    emitEvent(world, { type: 'enemyLeaked', entity, tick });
    world.deferred.destroy(entity);
  }
});

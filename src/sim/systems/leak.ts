import { Enemy, LeakCost, PathProgress, Renderable } from '../components.ts';
import { defineSystem } from '../ecs/world.ts';
import { GameState, Time } from '../singletons.ts';
import { isDead } from '../utils/damage.ts';
import { emitEvent } from '../utils/events.ts';
import { laneSample } from '../utils/lane.ts';
import { fillVolcano } from '../utils/volcano.ts';

/**
 * Enemies at the exit of their own lane fill the volcano's meter by their `LeakCost` and are destroyed. Until the meter
 * replaces lives (#438), the same fill also comes off lives, which may go below zero.
 */
export const Leak = defineSystem('Leak', (world) => {
  const state = world.singleton(GameState);
  const { tick } = world.singleton(Time);
  for (const [entity, , progress, cost, renderable] of world.query(Enemy, PathProgress, LeakCost, Renderable)) {
    // Destruction is deferred, so an enemy `Death` killed this tick is still here; it already counted as a kill.
    const exit = laneSample(world, progress.lane, progress.distance);
    if (!exit.atExit || isDead(world, entity)) continue;
    state.lives -= cost.fill;
    state.leaks += 1;
    fillVolcano(world, cost.fill, exit);
    emitEvent(world, { type: 'enemyLeaked', entity, x: exit.x, y: exit.y, assetId: renderable.assetId, fill: cost.fill, tick });
    world.deferred.destroy(entity);
  }
});

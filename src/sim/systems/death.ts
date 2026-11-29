import { Enemy, Health, Position } from '../components.ts';
import { defineSystem } from '../ecs/world.ts';
import { GameState, Time } from '../singletons.ts';
import { emitEvent } from '../utils/events.ts';

/** Enemies at or below zero health count a kill, emit `enemyKilled` and are destroyed. */
export const Death = defineSystem('Death', (world) => {
  const state = world.singleton(GameState);
  const { tick } = world.singleton(Time);
  for (const [entity, , health, position] of world.query(Enemy, Health, Position)) {
    if (health.current > 0) continue;
    state.kills += 1;
    emitEvent(world, { type: 'enemyKilled', entity, x: position.x, y: position.y, tick });
    world.deferred.destroy(entity);
  }
});

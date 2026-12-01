import { Bounty, Enemy, Health, Position } from '../components.ts';
import { defineSystem } from '../ecs/world.ts';
import { Build, GameState, Time } from '../singletons.ts';
import { emitEvent } from '../utils/events.ts';

/**
 * Enemies at or below zero health count a kill, pay their `Bounty` into gold, emit `enemyKilled` and are destroyed. An
 * enemy without `Bounty` still dies and pays nothing.
 */
export const Death = defineSystem('Death', (world) => {
  const state = world.singleton(GameState);
  const build = world.singleton(Build);
  const { tick } = world.singleton(Time);
  for (const [entity, , health, position] of world.query(Enemy, Health, Position)) {
    if (health.current > 0) continue;
    const bounty = world.get(entity, Bounty)?.gold ?? 0;
    state.kills += 1;
    build.gold += bounty;
    emitEvent(world, { type: 'enemyKilled', entity, x: position.x, y: position.y, bounty, tick });
    world.deferred.destroy(entity);
  }
});

import { Health, Position } from '../components.ts';
import type { Entity, World } from '../ecs/world.ts';
import { Time } from '../singletons.ts';
import { emitEvent } from './events.ts';

/**
 * Takes `amount` off the target's health and emits `enemyHit`. Ignores a target that is gone, has no
 * health, or already died this tick (its destruction is deferred), so a corpse is never hit again.
 */
export function applyDamage(world: World, target: Entity, amount: number): void {
  const health = world.get(target, Health);
  const position = world.get(target, Position);
  if (health === undefined || position === undefined || health.current <= 0) return;
  health.current -= amount;
  emitEvent(world, {
    type: 'enemyHit',
    entity: target,
    x: position.x,
    y: position.y,
    damage: amount,
    tick: world.singleton(Time).tick,
  });
}

/** True once health has run out; `Death` destroys such entities at the end of the tick. */
export function isDead(world: World, entity: Entity): boolean {
  const health = world.get(entity, Health);
  return health !== undefined && health.current <= 0;
}

import { Health, Position } from '../components.ts';
import type { Entity, World } from '../ecs/world.ts';
import { Time } from '../singletons.ts';
import { emitEvent } from './events.ts';

/**
 * Takes `amount` off the target's health and emits `enemyHit`. Ignores a target that is gone or has no health. A target
 * that already died this tick is still in the world (its destruction is deferred) and takes the hit, health going
 * further below zero: a bolt that visibly strikes it is a hit. `Death` still kills it, and emits `enemyKilled`, once.
 */
export function applyDamage(world: World, target: Entity, amount: number): void {
  const health = world.get(target, Health);
  const position = world.get(target, Position);
  if (health === undefined || position === undefined) return;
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

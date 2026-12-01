import { Enemy, Health, Position, TowerStats } from '../components.ts';
import type { Entity, World } from '../ecs/world.ts';
import { Time } from '../singletons.ts';
import { emitEvent } from './events.ts';

/**
 * Takes `amount` off the target's health, emits `enemyHit` and credits the `source` tower (see `creditHit`). Ignores a
 * target that is gone or has no health. A target that already died this tick is still in the world (its destruction is
 * deferred) and takes the hit, health going further below zero: a bolt that visibly strikes it is a hit. `Death` still
 * kills it, and emits `enemyKilled`, once.
 */
export function applyDamage(world: World, source: Entity, target: Entity, amount: number): void {
  const health = world.get(target, Health);
  const position = world.get(target, Position);
  if (health === undefined || position === undefined) return;
  const before = health.current;
  health.current -= amount;
  creditHit(world, source, target, before, amount);
  emitEvent(world, {
    type: 'enemyHit',
    entity: target,
    x: position.x,
    y: position.y,
    damage: amount,
    tick: world.singleton(Time).tick,
  });
}

/**
 * Credits only health actually removed, so overkill and hits on the already dead add nothing, and the kill only to the
 * hit that crossed zero: the towers' kills then add up to `GameState.kills`, which `Death` counts for enemies only. A
 * source that is gone, or isn't a tower, gets nothing.
 */
function creditHit(world: World, source: Entity, target: Entity, before: number, amount: number): void {
  const stats = world.get(source, TowerStats);
  if (stats === undefined) return;
  stats.damageDealt += Math.max(0, Math.min(amount, before));
  if (before > 0 && before - amount <= 0 && world.has(target, Enemy)) stats.kills += 1;
}

/** True once health has run out; `Death` destroys such entities at the end of the tick. */
export function isDead(world: World, entity: Entity): boolean {
  const health = world.get(entity, Health);
  return health !== undefined && health.current <= 0;
}

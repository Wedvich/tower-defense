import { Armour, Enemy, Health, Position, Renderable, TowerStats } from '../components.ts';
import { ARMOUR_BLOCK, ARMOUR_BLOCK_MAX_SHARE } from '../config.ts';
import type { Entity, World } from '../ecs/world.ts';
import { Time, type PendingHit } from '../singletons.ts';
import { emitEvent } from './events.ts';

/**
 * What a hit of `damage` takes off armour that has enough left: the hit less its block, `min(ARMOUR_BLOCK, damage ×
 * ARMOUR_BLOCK_MAX_SHARE)`. The selectors' `armourDamage` reads it too, so the panel can't drift from the hit.
 */
export function armourTake(damage: number): number {
  return damage - Math.min(ARMOUR_BLOCK, damage * ARMOUR_BLOCK_MAX_SHARE);
}

/** How a hit splits between armour and health. */
export interface HitSplit {
  readonly armour: number;
  readonly health: number;
}

/**
 * Splits a hit of `damage` on an enemy with `armourLeft` armour (see `docs/architecture/sim.md`, "Armour"). With none
 * left it all goes to health. Otherwise armour takes `armourTake(damage)`; when that's more than is left, armour takes
 * what's left and health the rest of the hit in proportion, `damage × (1 − left / take)`, so nothing is lost at the
 * boundary.
 */
export function splitHit(damage: number, armourLeft: number): HitSplit {
  if (armourLeft <= 0) return { armour: 0, health: damage };
  const take = armourTake(damage);
  if (take <= armourLeft) return { armour: take, health: 0 };
  // Same value as `damage × (1 − left / take)`, but whole where it should be: 5 on 1 left gives 3, not 2.9999….
  return { armour: armourLeft, health: damage - (armourLeft * damage) / take };
}

/**
 * Lands one hit: splits its damage between the target's `Armour` and `Health` (`splitHit`), credits its `source` tower
 * (see `creditHit`), emits `enemyHit` at the hit's contact point and, when the hit empties the armour, `armourBroken` at
 * the target's position. The only place a hit lands. `enemyHit` carries the target's `Renderable` asset id, `''`
 * without one: `Death` may destroy the target later this step, so render can't look it up. Ignores a target that is
 * gone or has no health. A target that already died this tick is still in the world (its destruction is deferred) and
 * takes the hit, health going further below zero: a bolt that visibly strikes it is a hit. `Death` still kills it, and
 * emits `enemyKilled`, once.
 */
export function applyDamage(world: World, hit: PendingHit): void {
  const { source, target, damage, x, y, height } = hit;
  const health = world.get(target, Health);
  if (health === undefined) return;
  const armour = world.get(target, Armour);
  const armourBefore = armour?.current ?? 0;
  const split = splitHit(damage, armourBefore);
  const healthBefore = health.current;
  health.current -= split.health;
  if (armour !== undefined) armour.current -= split.armour;
  creditHit(world, source, target, split.armour, healthBefore, split.health);
  const { tick } = world.singleton(Time);
  const assetId = world.get(target, Renderable)?.assetId ?? '';
  emitEvent(world, { type: 'enemyHit', entity: target, x, y, height, assetId, damage: split.health, armourDamage: split.armour, tick });
  if (armour === undefined || armourBefore <= 0 || armour.current > 0) return;
  const position = world.get(target, Position) ?? { x, y };
  emitEvent(world, { type: 'armourBroken', entity: target, x: position.x, y: position.y, tick });
}

/**
 * Credits the armour removed and only the health actually removed, so overkill and hits on the already dead add
 * nothing, and the kill only to the hit that crossed zero: the towers' kills then add up to `GameState.kills`, which
 * `Death` counts for enemies only. A source that is gone, or isn't a tower, gets nothing.
 */
function creditHit(world: World, source: Entity, target: Entity, armour: number, healthBefore: number, health: number): void {
  const stats = world.get(source, TowerStats);
  if (stats === undefined) return;
  stats.damageDealt += armour + Math.max(0, Math.min(health, healthBefore));
  if (healthBefore > 0 && healthBefore - health <= 0 && world.has(target, Enemy)) stats.kills += 1;
}

/** True once health has run out; `Death` destroys such entities at the end of the tick. */
export function isDead(world: World, entity: Entity): boolean {
  const health = world.get(entity, Health);
  return health !== undefined && health.current <= 0;
}

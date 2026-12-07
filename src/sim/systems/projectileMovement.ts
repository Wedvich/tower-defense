import { Body, Health, Position, Projectile, type PositionData, type ProjectileData } from '../components.ts';
import { DT, type Point } from '../config.ts';
import { defineSystem, type World } from '../ecs/world.ts';
import { PendingHits, Time } from '../singletons.ts';
import { firstContact } from '../utils/contact.ts';
import { hypot } from '../utils/detMath.ts';
import { emitEvent } from '../utils/events.ts';
import { boltHeight } from '../utils/launch.ts';

/**
 * Projectiles fly straight to their landing point at constant speed, never changing course or Facing. Each tick a bolt
 * checks the stretch it travels against its target's `Body` around where the target is this tick. On first contact it
 * stops at the contact point, records a hit there and disappears; one that reaches its landing point untouched emits
 * `projectileMissed` and disappears.
 */
export const ProjectileMovement = defineSystem('ProjectileMovement', (world) => {
  const hits = world.singleton(PendingHits).list;
  const { tick } = world.singleton(Time);
  for (const [entity, projectile, position] of world.query(Projectile, Position)) {
    const from = { x: position.x, y: position.y };
    const to = stepEnd(projectile, position);
    const contact = contactOnStep(world, projectile, from, to);
    if (contact !== null) {
      position.x = contact.x;
      position.y = contact.y;
      world.deferred.destroy(entity);
      const { source, target, damage, onHit } = projectile;
      hits.push({ source, target, damage, onHit, x: contact.x, y: contact.y, height: boltHeight(projectile, contact) });
      continue;
    }
    position.x = to.x;
    position.y = to.y;
    if (to.x !== projectile.landX || to.y !== projectile.landY) continue;
    world.deferred.destroy(entity);
    emitEvent(world, {
      type: 'projectileMissed',
      entity,
      x: projectile.landX,
      y: projectile.landY,
      heading: projectile.launchAngle,
      speed: projectile.tilesPerSecond,
      tick,
    });
  }
});

/** Where this tick's step ends: one step on, or the landing point once within a step of it. */
function stepEnd(projectile: ProjectileData, position: PositionData): Point {
  const dx = projectile.landX - position.x;
  const dy = projectile.landY - position.y;
  const distance = hypot(dx, dy);
  const stepLength = projectile.tilesPerSecond * DT;
  if (distance <= stepLength) return { x: projectile.landX, y: projectile.landY };
  return { x: position.x + (dx / distance) * stepLength, y: position.y + (dy / distance) * stepLength };
}

/**
 * Where the step from `from` to `to` first touches the target's body, or null. Checks Health too, so every recorded hit
 * is one `applyDamage` applies; a gone target is never touched, so its bolt flies on and misses.
 */
function contactOnStep(world: World, projectile: ProjectileData, from: Point, to: Point): Point | null {
  const target = world.get(projectile.target, Position);
  if (target === undefined || !world.has(projectile.target, Health)) return null;
  const radius = world.get(projectile.target, Body)?.radius ?? 0;
  const t = firstContact(from, to, target, radius);
  if (t === null) return null;
  return { x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t };
}

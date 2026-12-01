import { Health, Position, Projectile, type ProjectileData } from '../components.ts';
import { DT, PROJECTILE_HIT_RADIUS } from '../config.ts';
import { defineSystem, type World } from '../ecs/world.ts';
import { PendingHits, Time } from '../singletons.ts';
import { emitEvent } from '../utils/events.ts';

/**
 * Projectiles fly straight to their landing point at constant speed, never changing course or Facing. On arrival they
 * record a hit if their target is there, or emit `projectileMissed` if not, and disappear either way.
 */
export const ProjectileMovement = defineSystem('ProjectileMovement', (world) => {
  const hits = world.singleton(PendingHits).list;
  const { tick } = world.singleton(Time);
  for (const [entity, projectile, position] of world.query(Projectile, Position)) {
    const dx = projectile.landX - position.x;
    const dy = projectile.landY - position.y;
    const distance = Math.hypot(dx, dy);
    const stepLength = projectile.tilesPerSecond * DT;
    if (distance <= stepLength) {
      position.x = projectile.landX;
      position.y = projectile.landY;
      world.deferred.destroy(entity);
      if (targetAtLanding(world, projectile)) {
        hits.push({ source: projectile.source, target: projectile.target, damage: projectile.damage });
        continue;
      }
      emitEvent(world, {
        type: 'projectileMissed',
        entity,
        x: projectile.landX,
        y: projectile.landY,
        heading: projectile.launchAngle,
        speed: projectile.tilesPerSecond,
        tick,
      });
      continue;
    }
    position.x += (dx / distance) * stepLength;
    position.y += (dy / distance) * stepLength;
  }
});

/** Checks Health too, so every recorded hit is one `applyDamage` applies and no landed bolt goes unreported. */
function targetAtLanding(world: World, projectile: ProjectileData): boolean {
  const target = world.get(projectile.target, Position);
  if (target === undefined || !world.has(projectile.target, Health)) return false;
  return Math.hypot(target.x - projectile.landX, target.y - projectile.landY) <= PROJECTILE_HIT_RADIUS;
}

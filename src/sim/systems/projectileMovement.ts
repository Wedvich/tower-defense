import { Facing, Position, Projectile } from '../components.ts';
import { DT } from '../config.ts';
import { defineSystem } from '../ecs/world.ts';
import { PendingHits } from '../singletons.ts';

/**
 * Projectiles home on their target, facing where they fly, and record a hit when they reach it.
 * One whose target is gone flies on to where the target was last seen and disappears there without a hit.
 */
export const ProjectileMovement = defineSystem('ProjectileMovement', (world) => {
  const hits = world.singleton(PendingHits).list;
  for (const [entity, projectile, position, facing] of world.query(Projectile, Position, Facing)) {
    const target = world.get(projectile.target, Position);
    if (target !== undefined) {
      projectile.lastX = target.x;
      projectile.lastY = target.y;
    }
    const dx = projectile.lastX - position.x;
    const dy = projectile.lastY - position.y;
    const distance = Math.hypot(dx, dy);
    const stepLength = projectile.tilesPerSecond * DT;
    if (distance > 0) facing.angle = Math.atan2(dy, dx);

    if (distance <= stepLength) {
      position.x = projectile.lastX;
      position.y = projectile.lastY;
      if (target !== undefined) hits.push({ target: projectile.target, damage: projectile.damage });
      world.deferred.destroy(entity);
      continue;
    }
    position.x += (dx / distance) * stepLength;
    position.y += (dy / distance) * stepLength;
  }
});

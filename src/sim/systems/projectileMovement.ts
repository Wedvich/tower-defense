import { Position, Projectile, type ProjectileData } from '../components.ts';
import { DT, PROJECTILE_HIT_RADIUS } from '../config.ts';
import { defineSystem, type World } from '../ecs/world.ts';
import { PendingHits } from '../singletons.ts';

/**
 * Projectiles fly straight to their landing point at constant speed, never changing course or Facing. On arrival they
 * record a hit if their target is there, and disappear either way.
 */
export const ProjectileMovement = defineSystem('ProjectileMovement', (world) => {
  const hits = world.singleton(PendingHits).list;
  for (const [entity, projectile, position] of world.query(Projectile, Position)) {
    const dx = projectile.landX - position.x;
    const dy = projectile.landY - position.y;
    const distance = Math.hypot(dx, dy);
    const stepLength = projectile.tilesPerSecond * DT;
    if (distance <= stepLength) {
      position.x = projectile.landX;
      position.y = projectile.landY;
      if (targetAtLanding(world, projectile)) hits.push({ target: projectile.target, damage: projectile.damage });
      world.deferred.destroy(entity);
      continue;
    }
    position.x += (dx / distance) * stepLength;
    position.y += (dy / distance) * stepLength;
  }
});

function targetAtLanding(world: World, projectile: ProjectileData): boolean {
  const target = world.get(projectile.target, Position);
  if (target === undefined) return false;
  return Math.hypot(target.x - projectile.landX, target.y - projectile.landY) <= PROJECTILE_HIT_RADIUS;
}

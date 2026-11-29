import { Facing, Position, PreviousPosition, Projectile, Renderable, Tower } from '../components.ts';
import { PROJECTILE_SPEED } from '../config.ts';
import { defineSystem } from '../ecs/world.ts';
import { Time } from '../singletons.ts';

/** A tower with a target and its cooldown over spawns a projectile at its own position and restarts the cooldown. */
export const TowerFire = defineSystem('TowerFire', (world) => {
  const { tick } = world.singleton(Time);
  for (const [, tower, position, facing] of world.query(Tower, Position, Facing)) {
    if (tower.target === null || tick < tower.nextFireTick) continue;
    const target = tower.target;
    const targetPosition = world.get(target, Position);
    if (targetPosition === undefined) continue;

    tower.nextFireTick = tick + tower.fireIntervalTicks;
    const { x, y } = position;
    const { angle } = facing;
    world.deferred.spawn((_entity, add) => {
      add(Projectile, {
        target,
        damage: tower.damage,
        tilesPerSecond: PROJECTILE_SPEED,
        lastX: targetPosition.x,
        lastY: targetPosition.y,
      });
      add(Position, { x, y });
      add(PreviousPosition, { x, y });
      add(Facing, { angle });
      add(Renderable, { assetId: 'projectile.bolt' });
    });
  }
});

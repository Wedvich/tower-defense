import { Facing, Position, PreviousFacing, PreviousPosition, Projectile, Renderable, Tower } from '../components.ts';
import { PROJECTILE_SPEED, TOWER_AIM_TOLERANCE } from '../config.ts';
import { defineSystem } from '../ecs/world.ts';
import { Time } from '../singletons.ts';
import { angleDelta, headingTo } from '../utils/angle.ts';

/**
 * A tower with a target, its cooldown over and facing the target (within TOWER_AIM_TOLERANCE) spawns a
 * projectile at its own position, along its facing, and restarts the cooldown. A tower still turning
 * keeps its cooldown over and fires on the first aligned tick.
 */
export const TowerFire = defineSystem('TowerFire', (world) => {
  const { tick } = world.singleton(Time);
  for (const [source, tower, position, facing] of world.query(Tower, Position, Facing)) {
    if (tower.target === null || tick < tower.nextFireTick) continue;
    const target = tower.target;
    const targetPosition = world.get(target, Position);
    if (targetPosition === undefined) continue;
    if (Math.abs(angleDelta(facing.angle, headingTo(position, targetPosition))) > TOWER_AIM_TOLERANCE) continue;

    tower.nextFireTick = tick + tower.fireIntervalTicks;
    const { x, y } = position;
    const { angle } = facing;
    world.deferred.spawn((_entity, add) => {
      add(Projectile, {
        source,
        target,
        damage: tower.damage,
        tilesPerSecond: PROJECTILE_SPEED,
        lastX: targetPosition.x,
        lastY: targetPosition.y,
        launchAngle: angle,
        launchTick: tick,
      });
      add(Position, { x, y });
      add(PreviousPosition, { x, y });
      add(Facing, { angle });
      add(PreviousFacing, { angle });
      add(Renderable, { assetId: 'projectile.bolt' });
    });
  }
});

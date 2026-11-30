import { Facing, Position, PreviousFacing, PreviousPosition, Projectile, Renderable, Tower } from '../components.ts';
import { PROJECTILE_SPEED, TOWER_AIM_TOLERANCE } from '../config.ts';
import { defineSystem } from '../ecs/world.ts';
import { Time } from '../singletons.ts';
import { angleDelta, headingTo } from '../utils/angle.ts';
import { isBuilt } from '../utils/tower.ts';

/**
 * A tower with a target, its cooldown over and facing its aim (within TOWER_AIM_TOLERANCE) spawns a projectile at its
 * own position, bound for the aim, and restarts the cooldown. A tower still turning keeps its cooldown over and fires
 * on the first aligned tick. A tower still landing never fires.
 */
export const TowerFire = defineSystem('TowerFire', (world) => {
  const { tick } = world.singleton(Time);
  for (const [source, tower, position, facing] of world.query(Tower, Position, Facing)) {
    if (!isBuilt(world, source)) continue;
    const { target, aim } = tower;
    if (target === null || aim === null || tick < tower.nextFireTick) continue;
    const heading = headingTo(position, aim);
    if (Math.abs(angleDelta(facing.angle, heading)) > TOWER_AIM_TOLERANCE) continue;

    tower.nextFireTick = tick + tower.fireIntervalTicks;
    const { x, y } = position;
    const { angle } = facing;
    const { x: landX, y: landY } = aim;
    world.deferred.spawn((_entity, add) => {
      add(Projectile, {
        source,
        target,
        damage: tower.damage,
        tilesPerSecond: PROJECTILE_SPEED,
        landX,
        landY,
        launchAngle: angle,
        launchTick: tick,
      });
      add(Position, { x, y });
      add(PreviousPosition, { x, y });
      add(Facing, { angle: heading });
      add(PreviousFacing, { angle: heading });
      add(Renderable, { assetId: 'projectile.bolt' });
    });
  }
});

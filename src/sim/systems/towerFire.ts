import { Facing, Pitch, Position, PreviousFacing, PreviousPosition, Projectile, Renderable, Tower } from '../components.ts';
import { PROJECTILE_SPEED, TOWER_AIM_TOLERANCE, TOWER_PITCH_TOLERANCE } from '../config.ts';
import { defineSystem } from '../ecs/world.ts';
import { Time } from '../singletons.ts';
import { angleDelta, headingTo } from '../utils/angle.ts';
import { emitEvent } from '../utils/events.ts';
import { launchPitch } from '../utils/launch.ts';
import { isBuilt } from '../utils/tower.ts';

/**
 * A tower with a target, its cooldown over, facing its aim (within TOWER_AIM_TOLERANCE) and with its barrel at the
 * launch pitch for the aim (within TOWER_PITCH_TOLERANCE) spawns a projectile at its own position, bound for the aim,
 * restarts the cooldown and emits `towerFired`. Gating on the tilt here, not in render, makes the bolt leave along the
 * barrel at every speed (#166). A tower still turning or tilting keeps its cooldown over and fires on the first tick it
 * is on target. A tower without `Pitch` has a fixed barrel and is gated on its heading alone. A tower still landing
 * never fires.
 */
export const TowerFire = defineSystem('TowerFire', (world) => {
  const { tick } = world.singleton(Time);
  for (const [source, tower, position, facing] of world.query(Tower, Position, Facing)) {
    if (!isBuilt(world, source)) continue;
    const { target, aim } = tower;
    if (target === null || aim === null || tick < tower.nextFireTick) continue;
    const heading = headingTo(position, aim);
    if (Math.abs(angleDelta(facing.angle, heading)) > TOWER_AIM_TOLERANCE) continue;
    const barrel = world.get(source, Pitch);
    const desiredPitch = launchPitch(position, aim, barrel?.angle);
    if (barrel !== undefined && Math.abs(barrel.angle - desiredPitch) > TOWER_PITCH_TOLERANCE) continue;

    tower.nextFireTick = tick + tower.fireIntervalTicks;
    const { x, y } = position;
    const { angle } = facing;
    const pitch = barrel?.angle ?? desiredPitch;
    const { x: landX, y: landY } = aim;
    emitEvent(world, { type: 'towerFired', entity: source, x, y, angle, pitch, tick });
    world.deferred.spawn((_entity, add) => {
      add(Projectile, {
        source,
        target,
        damage: tower.damage,
        onHit: tower.onHit,
        tilesPerSecond: PROJECTILE_SPEED,
        launchX: x,
        launchY: y,
        landX,
        landY,
        launchAngle: angle,
        launchPitch: pitch,
        launchTick: tick,
      });
      add(Position, { x, y });
      add(PreviousPosition, { x, y });
      add(Facing, { angle: heading });
      add(PreviousFacing, { angle: heading });
      add(Renderable, { assetId: tower.projectileAssetId });
    });
  }
});

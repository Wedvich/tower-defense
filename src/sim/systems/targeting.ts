import { Enemy, Facing, PathProgress, Pitch, Position, Tower, type PositionData } from '../components.ts';
import { DT, PROJECTILE_SPEED } from '../config.ts';
import { defineSystem, type Entity, type World } from '../ecs/world.ts';
import { headingTo, turnToward } from '../utils/angle.ts';
import { isDead } from '../utils/damage.ts';
import { hypot } from '../utils/detMath.ts';
import { launchPitch, stepToward } from '../utils/launch.ts';
import { leadPoint } from '../utils/lead.ts';
import { inFog } from '../utils/regions.ts';
import { isBuilt } from '../utils/tower.ts';

/**
 * Each tower keeps its target while it is alive, in range and out of the fog; otherwise it picks the enemy in range and
 * out of the fog (`inFog`) furthest along the path (ties: lowest entity id), or none. It aims where a shot fired now would meet the target
 * (`Tower.aim`) and turns towards that by at most its turn rate per tick, the short way round. Its barrel (`Pitch`)
 * tilts towards the launch pitch for the aim at its own rate, at the same time. With no target it holds both its heading
 * and its tilt. A tower still landing is skipped.
 */
export const Targeting = defineSystem('Targeting', (world) => {
  for (const [entity, tower, position, facing] of world.query(Tower, Position, Facing)) {
    if (!isBuilt(world, entity)) continue;
    if (tower.target === null || !isValidTarget(world, tower.target, position, tower.range)) {
      tower.target = chooseTarget(world, position, tower.range);
    }
    tower.aim = tower.target === null ? null : (leadPoint(world, position, tower.target, PROJECTILE_SPEED) ?? null);
    if (tower.aim === null) continue;
    facing.angle = turnToward(facing.angle, headingTo(position, tower.aim), tower.turnRadiansPerSecond * DT);
    const pitch = world.get(entity, Pitch);
    if (pitch === undefined) continue;
    pitch.angle = stepToward(pitch.angle, launchPitch(position, tower.aim, pitch.angle), pitch.radiansPerSecond * DT);
  }
});

function isValidTarget(world: World, entity: Entity, from: PositionData, range: number): boolean {
  if (!world.has(entity, Enemy) || isDead(world, entity)) return false;
  const position = world.get(entity, Position);
  return position !== undefined && inRange(from, position, range) && !inFog(world, position);
}

function chooseTarget(world: World, from: PositionData, range: number): Entity | null {
  let best: Entity | null = null;
  let bestDistance = -Infinity;
  // Ascending entity order plus a strict comparison gives ties to the lowest id.
  for (const [entity, , position, progress] of world.query(Enemy, Position, PathProgress)) {
    if (progress.distance <= bestDistance || isDead(world, entity) || !inRange(from, position, range) || inFog(world, position)) continue;
    best = entity;
    bestDistance = progress.distance;
  }
  return best;
}

function inRange(from: PositionData, to: PositionData, range: number): boolean {
  return hypot(to.x - from.x, to.y - from.y) <= range;
}

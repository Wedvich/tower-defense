import { Enemy, Facing, Pitch, Position, Tower, type PositionData } from '../components.ts';
import { DT, PROJECTILE_SPEED } from '../config.ts';
import { defineSystem, type Entity, type World } from '../ecs/world.ts';
import { headingTo, turnToward } from '../utils/angle.ts';
import { isDead } from '../utils/damage.ts';
import { hypot } from '../utils/detMath.ts';
import { buildEnemyGrid, furthestInRange, type EnemyGrid } from '../utils/enemyGrid.ts';
import { launchPitch, stepToward } from '../utils/launch.ts';
import { leadPoint } from '../utils/lead.ts';
import { inFog } from '../utils/regions.ts';
import { isBuilt } from '../utils/tower.ts';

/**
 * Each tower keeps its target while it is alive, in range and out of the fog; otherwise it picks the enemy in range and
 * out of the fog (`inFog`) furthest along the path (ties: lowest entity id), or none. It aims where a shot fired now would meet the target
 * (`Tower.aim`) and turns towards that by at most its turn rate per tick, the short way round. Its barrel (`Pitch`)
 * tilts towards the launch pitch for the aim at its own rate, at the same time. With no target it holds both its heading
 * and its tilt. A tower still landing is skipped. Candidates come from an `EnemyGrid`, built at most once a tick and only
 * when some tower needs a new target, so a tower reads the enemies near it rather than all of them (#533).
 */
export const Targeting = defineSystem('Targeting', (world) => {
  let grid: EnemyGrid | null = null;
  for (const [entity, tower, position, facing] of world.query(Tower, Position, Facing)) {
    if (!isBuilt(world, entity)) continue;
    if (tower.target === null || !isValidTarget(world, tower.target, position, tower.range)) {
      grid ??= buildEnemyGrid(world);
      tower.target = furthestInRange(world, grid, position, tower.range);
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

function inRange(from: PositionData, to: PositionData, range: number): boolean {
  return hypot(to.x - from.x, to.y - from.y) <= range;
}

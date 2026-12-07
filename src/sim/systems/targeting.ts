import { Enemy, Facing, Pitch, Position, Tower, type PositionData, type TowerData } from '../components.ts';
import { DT, PROJECTILE_SPEED } from '../config.ts';
import { defineSystem, type Entity, type World } from '../ecs/world.ts';
import { headingTo, turnToward } from '../utils/angle.ts';
import { isDead } from '../utils/damage.ts';
import { hypot } from '../utils/detMath.ts';
import { buildEnemyGrid, furthestInRange, hasUncorrodedArmour, type EnemyGrid } from '../utils/enemyGrid.ts';
import { launchPitch, stepToward } from '../utils/launch.ts';
import { leadPoint } from '../utils/lead.ts';
import { inFog } from '../utils/regions.ts';
import { isBuilt } from '../utils/tower.ts';

/**
 * Each tower picks by its `Tower.targeting` among enemies in range and out of the fog (`inFog`), ties going to the
 * lowest entity id. `furthest` keeps its target while it is alive, in range and out of the fog, and otherwise picks the
 * enemy furthest along the path, or none. `uncorrodedArmourFirst` picks the enemy with uncorroded armour furthest
 * along, else keeps a valid target, else picks the furthest along; while it holds any other target it looks again each
 * tick, so a fresh brute walking past one already corroded is taken at once (#640). It aims where a shot fired now
 * would meet the target (`Tower.aim`) and turns towards that by at most its turn rate per tick, the short way round. Its barrel (`Pitch`)
 * tilts towards the launch pitch for the aim at its own rate, at the same time. With no target it holds both its heading
 * and its tilt. A tower still landing is skipped. Candidates come from an `EnemyGrid`, built at most once a tick and only
 * when some tower needs a new target, so a tower reads the enemies near it rather than all of them (#533).
 */
export const Targeting = defineSystem('Targeting', (world) => {
  let grid: EnemyGrid | null = null;
  const enemyGrid = (): EnemyGrid => (grid ??= buildEnemyGrid(world));
  for (const [entity, tower, position, facing] of world.query(Tower, Position, Facing)) {
    if (!isBuilt(world, entity)) continue;
    tower.target = chooseTarget(world, enemyGrid, tower, position);
    tower.aim = tower.target === null ? null : (leadPoint(world, position, tower.target, PROJECTILE_SPEED) ?? null);
    if (tower.aim === null) continue;
    facing.angle = turnToward(facing.angle, headingTo(position, tower.aim), tower.turnRadiansPerSecond * DT);
    const pitch = world.get(entity, Pitch);
    if (pitch === undefined) continue;
    pitch.angle = stepToward(pitch.angle, launchPitch(position, tower.aim, pitch.angle), pitch.radiansPerSecond * DT);
  }
});

function chooseTarget(world: World, enemyGrid: () => EnemyGrid, tower: TowerData, position: PositionData): Entity | null {
  const current = tower.target !== null && isValidTarget(world, tower.target, position, tower.range) ? tower.target : null;
  if (tower.targeting === 'uncorrodedArmourFirst' && (current === null || !hasUncorrodedArmour(world, current))) {
    const armoured = furthestInRange(world, enemyGrid(), position, tower.range, 'uncorrodedArmour');
    if (armoured !== null) return armoured;
  }
  return current ?? furthestInRange(world, enemyGrid(), position, tower.range, 'any');
}

function isValidTarget(world: World, entity: Entity, from: PositionData, range: number): boolean {
  if (!world.has(entity, Enemy) || isDead(world, entity)) return false;
  const position = world.get(entity, Position);
  return position !== undefined && inRange(from, position, range) && !inFog(world, position);
}

function inRange(from: PositionData, to: PositionData, range: number): boolean {
  return hypot(to.x - from.x, to.y - from.y) <= range;
}

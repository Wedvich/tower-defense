import { Enemy, Facing, PathProgress, Position, Tower, type PositionData } from '../components.ts';
import { defineSystem, type Entity, type World } from '../ecs/world.ts';
import { isDead } from '../utils/damage.ts';

/**
 * Each tower keeps its target while it is alive and in range; otherwise it picks the enemy in range
 * furthest along the path (ties: lowest entity id), or none. It faces its target.
 */
export const Targeting = defineSystem('Targeting', (world) => {
  for (const [, tower, position, facing] of world.query(Tower, Position, Facing)) {
    if (tower.target === null || !isValidTarget(world, tower.target, position, tower.range)) {
      tower.target = chooseTarget(world, position, tower.range);
    }
    if (tower.target === null) continue;
    const target = world.get(tower.target, Position);
    if (target !== undefined) facing.angle = Math.atan2(target.y - position.y, target.x - position.x);
  }
});

function isValidTarget(world: World, entity: Entity, from: PositionData, range: number): boolean {
  if (!world.has(entity, Enemy) || isDead(world, entity)) return false;
  const position = world.get(entity, Position);
  return position !== undefined && inRange(from, position, range);
}

function chooseTarget(world: World, from: PositionData, range: number): Entity | null {
  let best: Entity | null = null;
  let bestDistance = -Infinity;
  // Ascending entity order plus a strict comparison gives ties to the lowest id.
  for (const [entity, , position, progress] of world.query(Enemy, Position, PathProgress)) {
    if (progress.distance <= bestDistance || isDead(world, entity) || !inRange(from, position, range)) continue;
    best = entity;
    bestDistance = progress.distance;
  }
  return best;
}

function inRange(from: PositionData, to: PositionData, range: number): boolean {
  return Math.hypot(to.x - from.x, to.y - from.y) <= range;
}

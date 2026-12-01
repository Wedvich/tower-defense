import { Facing, Landing, Pitch, Position, PreviousFacing, PreviousPitch, Renderable, Tower, TowerStats } from '../components.ts';
import { TOWER_COST, TOWER_DAMAGE, TOWER_FIRE_INTERVAL_TICKS, TOWER_PITCH_RATE, TOWER_RANGE, TOWER_TURN_RATE, type Point } from '../config.ts';
import type { AddComponent, Entity, WorldReader } from '../ecs/world.ts';

/** What building a tower makes. `selectBuild` reads it too, so the ghost and range preview match the real tower. */
export const BASIC_TOWER = { assetId: 'tower.basic', range: TOWER_RANGE, cost: TOWER_COST } as const;

/**
 * Adds a basic tower's components, standing at the centre of integer `tile`. The starting tower and placed
 * towers both use it, so the two can't drift. `Selectable` is left to the caller.
 */
export function addTowerComponents(add: AddComponent, tile: Point): void {
  add(Tower, {
    range: BASIC_TOWER.range,
    damage: TOWER_DAMAGE,
    fireIntervalTicks: TOWER_FIRE_INTERVAL_TICKS,
    turnRadiansPerSecond: TOWER_TURN_RATE,
    nextFireTick: 0,
    target: null,
    aim: null,
  });
  add(TowerStats, { kills: 0, damageDealt: 0 });
  add(Position, { x: tile.x + 0.5, y: tile.y + 0.5 });
  add(Facing, { angle: 0 });
  add(PreviousFacing, { angle: 0 });
  add(Pitch, { angle: 0, radiansPerSecond: TOWER_PITCH_RATE });
  add(PreviousPitch, { angle: 0 });
  add(Renderable, { assetId: BASIC_TOWER.assetId });
}

/** Whether a tower has finished landing, so it may target and fire. The one place systems test for `Landing`. */
export function isBuilt(world: WorldReader, entity: Entity): boolean {
  return !world.has(entity, Landing);
}

/** Whether `entity` is a placed tower whose landing hasn't started: what `cancelTower` may remove. */
export function isPending(world: WorldReader, entity: Entity): boolean {
  return world.get(entity, Landing)?.elapsedTicks === 0;
}

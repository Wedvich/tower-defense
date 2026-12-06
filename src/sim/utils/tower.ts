import { Facing, Landing, Pitch, Position, PreviousFacing, PreviousPitch, Renderable, Tower, TowerStats, type TowerData } from '../components.ts';
import { TOWER_PITCH_RATE, TOWER_TIERS, TOWER_TURN_RATE, type Point, type TowerTierId } from '../config.ts';
import type { AddComponent, Entity, WorldReader } from '../ecs/world.ts';

/** The numbers a tier gives a tower. */
export type TierStats = Readonly<Pick<TowerData, 'damage' | 'fireIntervalTicks' | 'range'>>;

/**
 * A tier's damage, fire interval and range: the one place a tower's numbers come from. The tech tree's class buffs
 * go here (#607), so every caller sees them.
 */
export function tierStats(tier: TowerTierId): TierStats {
  const { damage, fireIntervalTicks, range } = TOWER_TIERS[tier];
  return { range, damage, fireIntervalTicks };
}

/** What building a tower makes. `selectBuild` reads it too, so the ghost and range preview match the real tower. */
export const BASIC_TOWER = {
  assetId: TOWER_TIERS.basic.assetId,
  range: tierStats('basic').range,
  cost: TOWER_TIERS.basic.cost,
} as const;

/**
 * Adds a tier-1 basic tower's components, standing at the centre of integer `tile`. The starting tower and placed
 * towers both use it, so the two can't drift. `Selectable` is left to the caller.
 */
export function addTowerComponents(add: AddComponent, tile: Point): void {
  const tier = 'basic';
  add(Tower, {
    tier,
    ...tierStats(tier),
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
  add(Renderable, { assetId: TOWER_TIERS[tier].assetId });
}

/** Whether a tower has finished landing, so it may target and fire. The one place systems test for `Landing`. */
export function isBuilt(world: WorldReader, entity: Entity): boolean {
  return !world.has(entity, Landing);
}

/** Whether `entity` is a placed tower whose landing hasn't started: what `cancelTower` may remove. */
export function isPending(world: WorldReader, entity: Entity): boolean {
  return world.get(entity, Landing)?.elapsedTicks === 0;
}

import { Deposit, Extractor, Position, Renderable, Selectable, type DepositData } from '../components.ts';
import { MINE_COST, MINE_INTERVAL_TICKS, MINE_YIELD, RESOURCE_TYPES, type Point, type ResourceType } from '../config.ts';
import type { AddComponent, Entity, WorldReader } from '../ecs/world.ts';

/** What building a gold mine makes. `selectBuild` reads it too, so the ghost matches the real mine. It has no range. */
export const GOLD_MINE = {
  assetId: 'mine.gold',
  range: 0,
  cost: MINE_COST,
  resource: 'gold',
  amount: MINE_YIELD,
  intervalTicks: MINE_INTERVAL_TICKS,
} as const;

/**
 * Adds a deposit of `resource` at the centre of integer `tile`. Every deposit the game makes goes through here, so each
 * is Selectable.
 */
export function addDepositComponents(add: AddComponent, resource: ResourceType, tile: Point): void {
  add(Position, { x: tile.x + 0.5, y: tile.y + 0.5 });
  add(Deposit, { resource });
  add(Renderable, { assetId: RESOURCE_TYPES[resource].depositAssetId });
  add(Selectable, {});
}

/** Adds a gold mine's components at the centre of integer `tile`, built on tick `tick`: it first pays one interval later. */
export function addMineComponents(add: AddComponent, tile: Point, tick: number): void {
  add(Position, { x: tile.x + 0.5, y: tile.y + 0.5 });
  add(Renderable, { assetId: GOLD_MINE.assetId });
  add(Extractor, {
    resource: GOLD_MINE.resource,
    amount: GOLD_MINE.amount,
    intervalTicks: GOLD_MINE.intervalTicks,
    nextPayoutTick: tick + GOLD_MINE.intervalTicks,
  });
  add(Selectable, {});
}

/** The deposit on integer `tile`, if there is one. */
export function depositAt(world: WorldReader, tile: Point): DepositData | undefined {
  for (const [, deposit, position] of world.query(Deposit, Position)) {
    if (isOn(position, tile)) return deposit;
  }
  return undefined;
}

/** The extractor standing on integer `tile`, if there is one. */
export function extractorAt(world: WorldReader, tile: Point): Entity | undefined {
  for (const [entity, , position] of world.query(Extractor, Position)) {
    if (isOn(position, tile)) return entity;
  }
  return undefined;
}

/** Whether an extractor already stands on integer `tile`. */
export function hasExtractor(world: WorldReader, tile: Point): boolean {
  return extractorAt(world, tile) !== undefined;
}

function isOn(position: Point, tile: Point): boolean {
  return Math.floor(position.x) === tile.x && Math.floor(position.y) === tile.y;
}

import { Facing, Landing, Pitch, Position, PreviousFacing, PreviousPitch, Renderable, Tower, TowerStats, type TowerData } from '../components.ts';
import { TOWER_PITCH_RATE, TOWER_TIERS, TOWER_TURN_RATE, type Point, type TowerTier, type TowerTierId } from '../config.ts';
import type { AddComponent, Entity, World, WorldReader } from '../ecs/world.ts';
import { Build, Time } from '../singletons.ts';
import { emitEvent } from './events.ts';
import { hasUnlock } from './unlocks.ts';

/** The numbers a tier gives a tower, with the status its hits apply. */
export type TierStats = Readonly<
  Pick<TowerData, 'damage' | 'onHit' | 'fireIntervalTicks' | 'range' | 'targeting' | 'projectileAssetId'>
>;

/**
 * A tier's damage, hit status, fire interval, range, target rule and projectile: the one place a tower's stats come
 * from. The tech tree's class buffs go here (#607), `onHit`'s `ticks` and `strength` included, so every caller sees
 * them; `targeting` and `projectileAssetId` aren't numbers and are copied as they are.
 */
export function tierStats(tier: TowerTierId): TierStats {
  const { damage, onHit, fireIntervalTicks, range, targeting, projectileAssetId } = TOWER_TIERS[tier];
  return { range, damage, onHit, fireIntervalTicks, targeting, projectileAssetId };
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

/** Why a tower can't upgrade to a tier now. */
export type UpgradeRefusal = 'notTower' | 'notBuilt' | 'notNext' | 'locked' | 'gold';

/** `checkUpgrade`'s answer. */
export type UpgradeCheck = { readonly ok: true } | { readonly ok: false; readonly reason: UpgradeRefusal };

const UPGRADE_OK: UpgradeCheck = { ok: true };

function refuse(reason: UpgradeRefusal): UpgradeCheck {
  return { ok: false, reason };
}

/**
 * The one upgrade rule: whether `entity` can upgrade to `to` now. It must be a built tower, `to.from` its current tier,
 * `to.requires` granted, and the player's gold at least `to.cost`. `ApplyCommands` and `selectSelection` both use it,
 * so the panel disables exactly what the sim would refuse.
 */
export function checkUpgrade(world: WorldReader, entity: Entity, to: TowerTierId): UpgradeCheck {
  const tower = world.get(entity, Tower);
  if (tower === undefined) return refuse('notTower');
  if (!isBuilt(world, entity)) return refuse('notBuilt');
  // A command can come from a replay or the debug hook, so `to` may not be a real tier at runtime.
  const row: TowerTier | undefined = TOWER_TIERS[to];
  if (row?.from !== tower.tier) return refuse('notNext');
  if (row.requires !== null && !hasUnlock(world, row.requires)) return refuse('locked');
  if (world.singleton(Build).gold < row.cost) return refuse('gold');
  return UPGRADE_OK;
}

/**
 * Upgrades `entity` to `to` if `checkUpgrade` allows it: spends the gold, writes `tierStats(to)` and `to` onto `Tower`,
 * swaps the model and emits `towerUpgraded`. Keeps `nextFireTick`, so an upgrade neither skips nor resets a cooldown.
 * Writes values only, so it applies at once and a second upgrade in the same step sees the new tier.
 */
export function upgradeTower(world: World, entity: Entity, to: TowerTierId): UpgradeCheck {
  const check = checkUpgrade(world, entity, to);
  const tower = world.get(entity, Tower);
  if (!check.ok || tower === undefined) return check;
  const row = TOWER_TIERS[to];
  world.singleton(Build).gold -= row.cost;
  Object.assign(tower, tierStats(to), { tier: to });
  const renderable = world.get(entity, Renderable);
  if (renderable !== undefined) renderable.assetId = row.assetId;
  const position = world.get(entity, Position) ?? { x: 0, y: 0 };
  emitEvent(world, {
    type: 'towerUpgraded',
    entity,
    tier: to,
    level: row.level,
    assetId: row.assetId,
    x: position.x,
    y: position.y,
    tick: world.singleton(Time).tick,
  });
  return check;
}

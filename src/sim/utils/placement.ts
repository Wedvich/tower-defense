import { Landing, Position, Tower } from '../components.ts';
import { TOWER_LANDING_TICKS, TOWER_TIERS, type Point, type TowerTypeName } from '../config.ts';
import type { Entity, World, WorldReader } from '../ecs/world.ts';
import { isBuildable, isCraterTile, isLaneTile, tileIndex } from '../map/query.ts';
import { Build, GameMap, Time } from '../singletons.ts';
import { inFog } from './regions.ts';
import { addMineComponents, depositAt, GOLD_MINE, hasExtractor } from './mine.ts';
import { addTowerComponents, isPending, isTowerTypeUnlocked, TOWER_BUILDS, type TowerBuild } from './tower.ts';

/** What the player can build. */
export type BuildKind = 'tower' | 'mine';

/** What building each kind makes, a tower per type: its model, its cost, and its range (0 for none). */
export const BUILDS = { tower: TOWER_BUILDS, mine: GOLD_MINE } as const;

/** What building `kind` makes; for a tower, that of type `tower`. A mine ignores `tower`. */
export function buildOf(kind: BuildKind, tower: TowerTypeName = 'basic'): TowerBuild {
  return kind === 'tower' ? BUILDS.tower[tower] : BUILDS.mine;
}

export type PlacementCheck =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: 'offMap' | 'locked' | 'terrain' | 'crater' | 'path' | 'deposit' | 'noDeposit' | 'occupied' | 'notUnlocked' | 'gold' };

/** The integer tile a ground point stands on. */
export function tileOf(point: Point): Point {
  return { x: Math.floor(point.x), y: Math.floor(point.y) };
}

function hasTower(world: WorldReader, tile: Point): boolean {
  for (const [, , position] of world.query(Tower, Position)) {
    const standing = tileOf(position);
    if (standing.x === tile.x && standing.y === tile.y) return true;
  }
  return false;
}

function includesTile(tiles: readonly Point[], tile: Point): boolean {
  return tiles.some(({ x, y }) => x === tile.x && y === tile.y);
}

/**
 * Whether `kind` may be built on integer `tile`: the one placement rule. `ApplyCommands` enforces it and the UI
 * previews it through `selectPlacement`. Either kind needs an unlocked region (`locked`), buildable terrain (`terrain`: not forest or mountain) off the
 * crater's footprint and ring (`crater`). A tower needs a free tile: not a lane, not a deposit, not another tower; then
 * its type (`tower`, basic when absent) unlocked (`notUnlocked`). A mine needs a gold deposit without a mine and ignores
 * `tower`. Either then needs its own cost in gold. `placedThisStep` holds tiles claimed earlier in this step, whose
 * buildings haven't spawned yet; they count as occupied.
 */
export function checkPlacement(
  world: WorldReader,
  tile: Point,
  kind: BuildKind = 'tower',
  tower: TowerTypeName = 'basic',
  placedThisStep: readonly Point[] = [],
): PlacementCheck {
  const map = world.singleton(GameMap);
  if (tileIndex(map, tile) === -1) return { ok: false, reason: 'offMap' };
  if (inFog(world, tile)) return { ok: false, reason: 'locked' };
  if (!isBuildable(map, tile)) return { ok: false, reason: 'terrain' };
  if (isCraterTile(map, tile)) return { ok: false, reason: 'crater' };
  if (kind === 'tower') {
    if (isLaneTile(map, tile)) return { ok: false, reason: 'path' };
    if (depositAt(world, tile) !== undefined) return { ok: false, reason: 'deposit' };
    if (hasTower(world, tile) || includesTile(placedThisStep, tile)) return { ok: false, reason: 'occupied' };
    if (!isTowerTypeUnlocked(world, tower)) return { ok: false, reason: 'notUnlocked' };
  } else {
    if (depositAt(world, tile)?.resource !== GOLD_MINE.resource) return { ok: false, reason: 'noDeposit' };
    if (hasExtractor(world, tile) || includesTile(placedThisStep, tile)) return { ok: false, reason: 'occupied' };
  }
  if (world.singleton(Build).gold < buildOf(kind, tower).cost) return { ok: false, reason: 'gold' };
  return { ok: true };
}

/**
 * Builds a tower of `type` on `tile`, at the type's base tier, if `checkPlacement` allows it, and records the tile in `placedThisStep`. The gold goes at
 * once and the spawn is deferred, so a second `placeTower` in the same step sees the new gold, and through
 * `placedThisStep` the claimed tile. The tower spawns pending, with `Landing` and without `Selectable`, which it gets
 * when it lands.
 */
export function placeTower(world: World, tile: Point, placedThisStep: Point[], type: TowerTypeName = 'basic'): PlacementCheck {
  const check = checkPlacement(world, tile, 'tower', type, placedThisStep);
  if (!check.ok) return check;
  world.singleton(Build).gold -= BUILDS.tower[type].cost;
  placedThisStep.push({ x: tile.x, y: tile.y });
  world.deferred.spawn((_, add) => {
    addTowerComponents(add, { x: tile.x, y: tile.y }, type);
    add(Landing, { elapsedTicks: 0, durationTicks: TOWER_LANDING_TICKS });
  });
  return check;
}

/**
 * Builds a gold mine on `tile` if `checkPlacement` allows it, the same way as `placeTower` but with no landing: it
 * stands at the end of this step, and first pays one interval after this step's `Time.tick`.
 */
export function placeMine(world: World, tile: Point, placedThisStep: Point[]): PlacementCheck {
  const check = checkPlacement(world, tile, 'mine', 'basic', placedThisStep);
  if (!check.ok) return check;
  world.singleton(Build).gold -= GOLD_MINE.cost;
  placedThisStep.push({ x: tile.x, y: tile.y });
  const { tick } = world.singleton(Time);
  world.deferred.spawn((_, add) => addMineComponents(add, { x: tile.x, y: tile.y }, tick));
  return check;
}

/**
 * Removes a pending tower and refunds its own tier's full cost; returns whether it did. Leaves anything else alone: a tower whose
 * landing has started, a landed or starting tower, an entity that isn't a tower. The destroy is deferred, so the
 * caller must not cancel the same entity twice in one step.
 */
export function cancelTower(world: World, entity: Entity): boolean {
  const tower = world.get(entity, Tower);
  if (tower === undefined || !isPending(world, entity)) return false;
  world.singleton(Build).gold += TOWER_TIERS[tower.tier].cost;
  world.deferred.destroy(entity);
  return true;
}

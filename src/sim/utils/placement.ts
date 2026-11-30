import { Position, Selectable, Tower } from '../components.ts';
import { MAP_HEIGHT, MAP_WIDTH, type Point } from '../config.ts';
import type { World, WorldReader } from '../ecs/world.ts';
import { Build, Path } from '../singletons.ts';
import { pathTiles } from './path.ts';
import { addTowerComponents } from './tower.ts';

export type PlacementCheck =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: 'offMap' | 'path' | 'occupied' | 'limit' };

/** The integer tile a ground point stands on. */
export function tileOf(point: Point): Point {
  return { x: Math.floor(point.x), y: Math.floor(point.y) };
}

function isOnMap({ x, y }: Point): boolean {
  return Number.isInteger(x) && Number.isInteger(y) && x >= 0 && x < MAP_WIDTH && y >= 0 && y < MAP_HEIGHT;
}

function isOccupied(world: WorldReader, tile: Point): boolean {
  for (const [, , position] of world.query(Tower, Position)) {
    const standing = tileOf(position);
    if (standing.x === tile.x && standing.y === tile.y) return true;
  }
  return false;
}

/**
 * Whether a tower may be built on integer `tile`: the one placement rule. `ApplyCommands` enforces it and the
 * UI previews it through `selectPlacement`. Sees only towers already spawned, so with a limit above 1, two
 * `placeTower`s in one step could share a tile. `limit` covers that while the limit is 1.
 */
export function checkPlacement(world: WorldReader, tile: Point): PlacementCheck {
  if (!isOnMap(tile)) return { ok: false, reason: 'offMap' };
  if (pathTiles(world.singleton(Path).waypoints).some(({ x, y }) => x === tile.x && y === tile.y)) {
    return { ok: false, reason: 'path' };
  }
  if (isOccupied(world, tile)) return { ok: false, reason: 'occupied' };
  if (world.singleton(Build).towersLeft <= 0) return { ok: false, reason: 'limit' };
  return { ok: true };
}

/**
 * Builds a tower on `tile` if `checkPlacement` allows it. The count drops at once and the spawn is deferred,
 * so a second `placeTower` in the same step sees the new count.
 */
export function placeTower(world: World, tile: Point): PlacementCheck {
  const check = checkPlacement(world, tile);
  if (!check.ok) return check;
  world.singleton(Build).towersLeft -= 1;
  world.deferred.spawn((_, add) => {
    addTowerComponents(add, { x: tile.x, y: tile.y });
    add(Selectable, {});
  });
  return check;
}

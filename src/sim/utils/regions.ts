import type { Point } from '../config.ts';
import type { World, WorldReader } from '../ecs/world.ts';
import type { GameMapData } from '../map/build.ts';
import { regionOf } from '../map/query.ts';
import { Build, GameMap, Regions, Time, type RegionsData } from '../singletons.ts';
import { emitEvent } from './events.ts';

/** What unlocking a region costs. Gold only for now; the tech tree may add to it. */
export type Cost = { readonly gold: number };

/** Gold per region already unlocked, the start region included: the first unlock costs this, the second twice it. */
export const UNLOCK_GOLD_PER_REGION = 100;

/** A new game's region state on `map`: only the start region unlocked. */
export function startRegions(map: Pick<GameMapData, 'regions' | 'start'>): RegionsData {
  return { unlocked: map.regions.map((_, index) => index === map.start) };
}

export function isUnlocked(world: WorldReader, region: number): boolean {
  return world.singleton(Regions).unlocked[region] === true;
}

/**
 * Whether `point` is in the fog: its region is locked. Off the map is never in the fog. The sim's one fog rule;
 * `Targeting`, `select` and render's `pickAt` read it.
 */
export function inFog(world: WorldReader, point: Point): boolean {
  const region = regionOf(world.singleton(GameMap), { x: Math.floor(point.x), y: Math.floor(point.y) });
  return region !== undefined && !isUnlocked(world, region);
}

/** The one cost rule for unlocking `region`: gold rising with the number of regions already unlocked. */
export function unlockCost(world: WorldReader, _region: number): Cost {
  const unlocked = world.singleton(Regions).unlocked.filter(Boolean).length;
  return { gold: UNLOCK_GOLD_PER_REGION * unlocked };
}

/** Whether `region` is a locked region of the map that shares an edge with an unlocked one. Ignores the cost. */
export function isUnlockable(world: WorldReader, region: number): boolean {
  const map = world.singleton(GameMap);
  const here = map.regions[region];
  if (!Number.isInteger(region) || here === undefined || isUnlocked(world, region)) return false;
  return map.regions.some(
    (other, index) => isUnlocked(world, index) && Math.abs(other.x - here.x) + Math.abs(other.y - here.y) === here.size,
  );
}

/**
 * Unlocks `region` if it is unlockable and affordable: pays `unlockCost`, sets its flag and emits `regionUnlocked`.
 * Returns whether it did. Opens no lane: lanes go live by wave alone.
 */
export function unlockRegion(world: World, region: number): boolean {
  if (!isUnlockable(world, region)) return false;
  const cost = unlockCost(world, region);
  const build = world.singleton(Build);
  if (build.gold < cost.gold) return false;
  build.gold -= cost.gold;
  world.singleton(Regions).unlocked[region] = true;
  emitEvent(world, { type: 'regionUnlocked', region, tick: world.singleton(Time).tick });
  return true;
}

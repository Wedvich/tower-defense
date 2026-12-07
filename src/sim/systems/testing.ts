/** Test helpers for system tests. Not part of the game; only imported by *.test.ts files. */
import { Deposit, Facing, Pitch, Position, Projectile, Tower, TowerStats, type PitchData, type TowerData } from '../components.ts';
import { ENEMY_TYPES, REGION_SIZE, START_TOWER_TILE as REGION_TOWER_TILE, type Point } from '../config.ts';
import type { Entity, World } from '../ecs/world.ts';
import { buildMap } from '../map/build.ts';
import { FIRST_MAP } from '../map/first.ts';
import type { MapDef, RegionDef } from '../map/types.ts';
import { regionCore } from '../map/query.ts';
import type { PathGeometry } from '../utils/path.ts';
import { GameMap, Regions, type PendingHit } from '../singletons.ts';
import { addEnemyComponents } from '../utils/enemy.ts';
import { inFog, startRegions } from '../utils/regions.ts';
import { createWorld, step } from '../world.ts';

const START_MAP = buildMap(FIRST_MAP);
const START_REGION = START_MAP.regions[START_MAP.start] ?? { x: 0, y: 0, size: 0 };

/**
 * The north-west tile of the start region's core in a new world. Before the big map (#285) the whole map was a 16×13
 * field from (0, 0); it now sits here, so tests written against it add this.
 */
export const FIELD: Point = regionCore(START_REGION);

/** The first lane in a new world, as an index into `GameMap.lanes`: the lane `Spawn` starts on and `addEnemy` uses. */
export const START_LANE_INDEX = 0;

/** The geometry of `START_LANE_INDEX`, for tests that need its length. */
export const START_LANE: PathGeometry = startLane();

function startLane(): PathGeometry {
  const lane = START_MAP.lanes[START_LANE_INDEX];
  if (lane === undefined) throw new Error('FIRST_MAP has no lanes');
  return lane.geometry;
}

/**
 * `FIRST_MAP` with the start region's lane from before the crater (#448) as its only lane, and no crater: a U opening
 * west, east along the old field's row 2.5, south down its column 12.5, west along its row 10.5 to its column 2. That
 * leg stops short of the old field's west edge to clear `setupGame`'s starting tower on (1, 10), so everything
 * `setupGame` builds here is placeable. System tests that walk enemies past towers use it, so a new `FIRST_MAP` layout
 * doesn't move every enemy they place.
 */
export const FIELD_MAP: MapDef = {
  regions: FIRST_MAP.regions,
  start: FIRST_MAP.start,
  lanes: [{ waypoints: [field(0, 2.5), field(12.5, 2.5), field(12.5, 10.5), field(2, 10.5)] }],
};

/** The geometry of `FIELD_MAP`'s lane. */
export const FIELD_LANE: PathGeometry = fieldLane();

function fieldLane(): PathGeometry {
  const lane = buildMap(FIELD_MAP).lanes[0];
  if (lane === undefined) throw new Error('FIELD_MAP has no lane');
  return lane.geometry;
}

/** A new world on `FIELD_MAP`. */
export function fieldWorld(seed = 1): World {
  const world = createWorld({ seed });
  useMap(world, FIELD_MAP);
  return world;
}

/** A region of plain grass with no deposits, for test maps. */
export function grassRegion(): RegionDef {
  return { terrain: Array.from({ length: REGION_SIZE }, () => '.'.repeat(REGION_SIZE)), deposits: [] };
}

/**
 * Gives `world` the map built from `def` in place of `FIRST_MAP`: how a test gets lanes of its own, live or not. Its
 * regions start as a new game's do, only the start region unlocked.
 */
export function useMap(world: World, def: MapDef): void {
  const map = buildMap(def);
  Object.assign(world.singleton(GameMap), map);
  Object.assign(world.singleton(Regions), startRegions(map));
}

/** Point `(x, y)` of the old 16×13 field, in world tiles. */
export function field(x: number, y: number): Point {
  return { x: FIELD.x + x, y: FIELD.y + y };
}

/** The tile `setupGame` puts the starting tower on, in world tiles. */
export const START_TOWER_TILE: Point = { x: START_REGION.x + REGION_TOWER_TILE.x, y: START_REGION.y + REGION_TOWER_TILE.y };

/** Every deposit `setupGame` creates, in world tiles, in creation order: every region's, locked or not. */
export const MAP_DEPOSITS = START_MAP.deposits;

/** The deposits in the start region, the only ones a new game can mine, in creation order. */
export const START_DEPOSITS = MAP_DEPOSITS.filter(({ region }) => region === START_MAP.start);

/**
 * A set-up game's one gold deposit out of the fog: the start region's, as every other region starts locked (#571).
 * Throws unless exactly one qualifies, so a map change that clears or adds one fails here, not as a puzzling mismatch.
 */
export function startDeposit(world: World): Entity {
  const [deposit, ...rest] = [...world.query(Deposit, Position)]
    .filter(([, deposit, position]) => deposit.resource === 'gold' && !inFog(world, position))
    .map(([entity]) => entity);
  if (deposit === undefined || rest.length > 0) throw new Error(`expected one gold deposit out of the fog, found ${rest.length + (deposit === undefined ? 0 : 1)}`);
  return deposit;
}

/** A hit source that is no entity, for hits whose credit a test doesn't care about. Entity ids start at 1. */
export const NO_SOURCE: Entity = -1;

/** A contact point for hits whose position a test doesn't care about. */
export const ANY_CONTACT = { x: 0, y: 0, height: 0.6 } as const;

/** A hit as `ProjectileMovement` records it, of `damage` with no status on `target`, touching it at `at`. */
export function pendingHit(source: Entity, target: Entity, damage: number, at: Pick<PendingHit, 'x' | 'y' | 'height'> = ANY_CONTACT): PendingHit {
  return { source, target, damage, onHit: null, ...at };
}

export function stepN(world: World, ticks: number): void {
  for (let i = 0; i < ticks; i++) step(world);
}

/**
 * A grunt `distance` tiles along lane `lane` (by default the lane `Spawn` starts on), with the immediate API, bypassing the spawner: 10 health, a 2-gold bounty,
 * walking at `tilesPerSecond` and adding `fill` to the meter when it leaks.
 */
export function addEnemy(world: World, distance: number, tilesPerSecond: number, fill = 1, lane = START_LANE_INDEX): Entity {
  const entity = world.create();
  const type = { ...ENEMY_TYPES.grunt, tilesPerSecond, meterFill: fill };
  addEnemyComponents((def, data) => world.add(entity, def, data), world, lane, type, distance);
  return entity;
}

/**
 * A tower at `(x, y)` with the immediate API; stats default to small round numbers that tests can reason about. Its
 * barrel starts level and tilts effectively instantly, like its turn; tilting tests pass their own `pitch`.
 */
export function addTower(world: World, x: number, y: number, stats: Partial<TowerData> = {}, pitch: Partial<PitchData> = {}): Entity {
  const entity = world.create();
  world.add(entity, Tower, {
    tier: 'basic',
    range: 2,
    damage: 4,
    onHit: null,
    fireIntervalTicks: 30,
    targeting: 'furthest',
    projectileAssetId: 'projectile.bolt',
    nextFireTick: 0,
    target: null,
    aim: null,
    // Effectively instant, so tests about other things need not wait for the turn; turning tests set their own.
    turnRadiansPerSecond: 1000,
    ...stats,
  });
  world.add(entity, TowerStats, { kills: 0, damageDealt: 0 });
  world.add(entity, Position, { x, y });
  world.add(entity, Facing, { angle: 0 });
  world.add(entity, Pitch, { angle: 0, radiansPerSecond: 1000, ...pitch });
  return entity;
}

export function projectiles(world: World): Entity[] {
  return [...world.query(Projectile)].map(([entity]) => entity);
}

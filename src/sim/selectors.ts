import { TICK_RATE, TOWER_TIERS, type EnemyTypeName, type Point, type ResourceType, type TargetRule, type TowerTier, type TowerTierId, type TowerTypeName } from './config.ts';
import { Armour, Deposit, Enemy, Extractor, Health, Landing, Position, Selectable, Speed, Starter, StatusEffects, Tower, TowerStats, type HitStatus, type TowerData } from './components.ts';
import type { Entity, WorldReader } from './ecs/world.ts';
import type { GameEvent } from './events.ts';
import type { GameMapData, MapRegion } from './map/build.ts';
import { isBuildable, isCraterTile, isLaneTile, regionCore } from './map/query.ts';
import { TERRAIN_KINDS } from './map/terrain.ts';
import type { TerrainKind } from './map/types.ts';
import { Build, Events, GameMap, GameState, Selection, Spawner, Time, Volcano, type SpawnerData } from './singletons.ts';
import { laneOpenWave, liveLaneCount } from './utils/lane.ts';
import { hasExtractor } from './utils/mine.ts';
import { pathTiles } from './utils/path.ts';
import { buildOf, checkPlacement, tileOf, type BuildKind, type PlacementCheck } from './utils/placement.ts';
import { BASIC_TOWER, checkUpgrade, isTowerTypeUnlocked, tierStats, type UpgradeCheck } from './utils/tower.ts';
import { hitArmourDamage } from './utils/damage.ts';
import { isActive } from './utils/status.ts';
import { isUnlockable, isUnlocked, unlockCost, type Cost } from './utils/regions.ts';
import { craterCentre, eruptionThreshold } from './utils/volcano.ts';
import { awaitingClear, breakEndTick, callWaveReward, canCallWave, enemiesOnField } from './utils/wave.ts';

export interface Clock {
  readonly tick: number;
  readonly paused: boolean;
  readonly speed: number;
}

export function selectClock(world: WorldReader): Clock {
  const { tick, paused, speed } = world.singleton(Time);
  return { tick, paused, speed };
}

export interface GoldView {
  readonly gold: number;
  /** Gold one tower costs. */
  readonly towerCost: number;
  /** Towers the player can afford now: `floor(gold / towerCost)`. */
  readonly towersLeft: number;
}

export interface Hud extends Clock, GoldView, WaveView {
  readonly kills: number;
  readonly leaks: number;
  readonly volcano: VolcanoView;
}

export function selectHud(world: WorldReader): Hud {
  const { kills, leaks } = world.singleton(GameState);
  return { ...selectClock(world), kills, leaks, volcano: selectVolcano(world), ...selectGold(world), ...selectWave(world) };
}

export interface VolcanoView {
  /** The crater's centre point, or null on a map without a crater. */
  readonly crater: Point | null;
  /** The meter's fill, from 0 up to (not reaching) `threshold`. */
  readonly fill: number;
  /** The fill the next eruption needs. */
  readonly threshold: number;
  /** Eruptions so far. */
  readonly eruptions: number;
}

export function selectVolcano(world: WorldReader): VolcanoView {
  const { fill, eruptions } = world.singleton(Volcano);
  return { crater: craterCentre(world), fill, threshold: eruptionThreshold(eruptions), eruptions };
}

export interface WaveView {
  /** The current wave's number, counting from 1; 0 before the first spawn. */
  readonly wave: number;
  /**
   * `'spawning'` while the wave spawns and after its last spawn until the field is clear (every enemy killed or leaked),
   * and before wave 1; `'break'` from then until the next wave starts.
   */
  readonly wavePhase: 'spawning' | 'break';
  /** Game seconds until the next wave starts (ticks left / `TICK_RATE`); 0 until the break starts. Round up for display. */
  readonly breakSecondsLeft: number;
  /** Whether a `callWave` now would bring the next wave forward. */
  readonly canCallWave: boolean;
  /** Gold a `callWave` now would pay; 0 when `canCallWave` is false. */
  readonly callReward: number;
  /** Enemies on the field plus those the current wave still has to spawn; 0 in a break. */
  readonly enemiesLeft: number;
  /** Lanes spawning enemies this wave (wave 1's before the first spawn). */
  readonly lanesLive: number;
  /** The wave the next lane opens in; null once every lane is open. */
  readonly nextLaneWave: number | null;
}

/** The tick the next wave starts, or null until the break starts. */
function nextWaveTick(spawner: Readonly<SpawnerData>, onField: number, tick: number): number | null {
  if (spawner.wave === 0 || spawner.leftInWave > 0) return null;
  // The step that cleared the field started the break; `Spawn` stores its end on the next tick.
  if (awaitingClear(spawner)) return onField === 0 ? breakEndTick(tick) : null;
  return spawner.nextSpawnTick;
}

function selectWave(world: WorldReader): WaveView {
  const spawner = world.singleton(Spawner);
  const { tick } = world.singleton(Time);
  const onField = enemiesOnField(world);
  const next = nextWaveTick(spawner, onField, tick);
  const lanes = world.singleton(GameMap).lanes.length;
  const lanesLive = liveLaneCount(lanes, spawner.wave);
  return {
    wave: spawner.wave,
    wavePhase: next === null ? 'spawning' : 'break',
    breakSecondsLeft: next === null ? 0 : (next - tick) / TICK_RATE,
    canCallWave: canCallWave(spawner, tick),
    callReward: callWaveReward(spawner, tick),
    enemiesLeft: onField + spawner.leftInWave,
    lanesLive,
    nextLaneWave: lanesLive < lanes ? laneOpenWave(lanesLive) : null,
  };
}

function selectGold(world: WorldReader): GoldView {
  const { gold } = world.singleton(Build);
  const towerCost = BASIC_TOWER.cost;
  return { gold, towerCost, towersLeft: Math.floor(gold / towerCost) };
}

export interface BuildView extends GoldView {
  /** What placing the selected kind builds: the ghost draws this asset, and the range preview uses `range`. */
  readonly assetId: string;
  /** In tiles; 0 for a building with no range, which draws no range ring. */
  readonly range: number;
  /** Gold building one of this kind costs. */
  readonly cost: number;
  /** False when the tower type's unlock isn't granted; always true for a mine. */
  readonly unlocked: boolean;
  /** A placed tower whose landing hasn't started (placed while paused), and its tile; what `cancelTower` takes. */
  readonly pending: { readonly entity: Entity; readonly tile: Point } | null;
}

/**
 * What building `kind` makes and costs, for a tower those of type `tower` (basic when absent), whether it's unlocked,
 * with the gold and any pending tower.
 */
export function selectBuild(world: WorldReader, kind: BuildKind = 'tower', tower: TowerTypeName = 'basic'): BuildView {
  const { assetId, range, cost } = buildOf(kind, tower);
  const unlocked = kind !== 'tower' || isTowerTypeUnlocked(world, tower);
  return { ...selectGold(world), assetId, range, cost, unlocked, pending: selectPending(world) };
}

function selectPending(world: WorldReader): BuildView['pending'] {
  for (const [entity, landing, position] of world.query(Landing, Position)) {
    if (landing.elapsedTicks === 0) return { entity, tile: tileOf(position) };
  }
  return null;
}

/**
 * Whether `kind` may be built on integer `tile`, by the same rule `placeTower` and `placeMine` enforce. Cheap enough
 * to call once per frame.
 */
export function selectPlacement(
  world: WorldReader,
  tile: Point,
  kind: BuildKind = 'tower',
  tower: TowerTypeName = 'basic',
): PlacementCheck {
  return checkPlacement(world, tile, kind, tower);
}

/**
 * The tiles `kind` can be built on right now, where it needs a site: for a mine, each deposit tile `selectPlacement`
 * allows. A tower can go on any free tile, so it has no sites. In deposit creation order. Render reads it every frame
 * while a mine is being placed.
 */
export function selectBuildSites(world: WorldReader, kind: BuildKind): Point[] {
  if (kind !== 'mine') return [];
  const sites: Point[] = [];
  for (const [, , position] of world.query(Deposit, Position)) {
    const tile = tileOf(position);
    if (checkPlacement(world, tile, kind).ok) sites.push(tile);
  }
  return sites;
}

export interface LaneView {
  /** In walking order, in world tiles: the first is the spawn, the last the exit. */
  readonly waypoints: readonly Point[];
  /** Integer tiles the lane covers, on the map or not; tile `(x, y)` spans `[x, x+1) × [y, y+1)`. */
  readonly tiles: readonly Point[];
}

export interface RegionView extends MapRegion {
  /** The region's lane core, centred in it; the default camera fits the start region's. */
  readonly core: MapRegion;
}

export interface MapView {
  /** In tiles: the map spans x in [0, width], y in [0, height]. */
  readonly width: number;
  readonly height: number;
  /** Each tile's terrain, row-major: tile `(x, y)` is at `y * width + x`. */
  readonly terrain: readonly TerrainKind[];
  /** Per tile, row-major: whether any lane covers it. */
  readonly laneTile: readonly boolean[];
  /**
   * Per tile, row-major: whether a tower could stand on it as far as the static map goes (terrain, crater and lanes). Units,
   * deposits and buildings can still block it; `selectPlacement` has the whole rule.
   */
  readonly buildable: readonly boolean[];
  /** Row-major over the region grid, so an index is stable. */
  readonly regions: readonly RegionView[];
  /** The start region's index into `regions`. */
  readonly start: number;
  /** In `MapDef` order, which is the order they open. */
  readonly lanes: readonly LaneView[];
  /** The crater footprint's centre point, or null on a map without a crater. */
  readonly crater: Point | null;
}

/** One view per map; the map never changes after it's built. */
const mapViews = new WeakMap<GameMapData, MapView>();

/** The static map. Built on the first call for a world and shared after that, so it's cheap to call every frame. */
export function selectMap(world: WorldReader): MapView {
  const map = world.singleton(GameMap);
  const cached = mapViews.get(map);
  if (cached !== undefined) return cached;
  const view: MapView = {
    width: map.width,
    height: map.height,
    terrain: map.terrain.map((index) => TERRAIN_KINDS[index] ?? 'grass'),
    laneTile: map.laneTile,
    buildable: map.terrain.map((_, index) => {
      const tile = { x: index % map.width, y: Math.floor(index / map.width) };
      return isBuildable(map, tile) && !isCraterTile(map, tile) && !isLaneTile(map, tile);
    }),
    regions: map.regions.map((region) => ({ ...region, core: regionCore(region) })),
    start: map.start,
    lanes: map.lanes.map(({ geometry }) => {
      const waypoints = geometry.waypoints.map(({ x, y }) => ({ x, y }));
      return { waypoints, tiles: pathTiles(waypoints) };
    }),
    crater: map.crater,
  };
  mapViews.set(map, view);
  return view;
}

export interface RegionStateView extends MapRegion {
  /** Whether the player has unlocked it; a locked region is in the fog and can't be built on. */
  readonly unlocked: boolean;
  /** Whether an `unlockRegion` could unlock it now, gold aside: locked and sharing an edge with an unlocked region. */
  readonly unlockable: boolean;
  /** What unlocking it costs now (`unlockCost`); compare `gold` with the player's. Meaningless once unlocked. */
  readonly cost: Cost;
}

/** Each region's bounds and unlock state, in `selectMap().regions` order. Allocates a fresh array; call it on change, not per frame. */
export function selectRegions(world: WorldReader): RegionStateView[] {
  return world.singleton(GameMap).regions.map(({ x, y, size }, index) => ({
    x,
    y,
    size,
    unlocked: isUnlocked(world, index),
    unlockable: isUnlockable(world, index),
    cost: unlockCost(world, index),
  }));
}

/** A minimap dot's kind: the third number of each `selectMinimapDots` triple. */
export const MINIMAP_DOT_KINDS = { enemy: 0, tower: 1, mine: 2 } as const;

export type MinimapDotKind = (typeof MINIMAP_DOT_KINDS)[keyof typeof MINIMAP_DOT_KINDS];

/**
 * Writes one `x, y, kind` triple per mine, tower and live enemy into `out` from index 0, in that order so enemies draw
 * on top, and returns the number of dots. `x, y`: the entity's Position, in tiles. `out` is the caller's buffer, reused
 * every frame: only ever grown, never replaced or truncated, so entries past `3 * count` are stale. Allocates nothing
 * once `out` is big enough.
 */
export function selectMinimapDots(world: WorldReader, out: number[]): number {
  let index = 0;
  for (const [, , position] of world.query(Extractor, Position)) index = writeDot(out, index, position, MINIMAP_DOT_KINDS.mine);
  for (const [, , position] of world.query(Tower, Position)) index = writeDot(out, index, position, MINIMAP_DOT_KINDS.tower);
  for (const [, , position] of world.query(Enemy, Position)) index = writeDot(out, index, position, MINIMAP_DOT_KINDS.enemy);
  return index / 3;
}

function writeDot(out: number[], index: number, position: Point, kind: MinimapDotKind): number {
  out[index] = position.x;
  out[index + 1] = position.y;
  out[index + 2] = kind;
  return index + 3;
}

/** Events from the most recent step. Read after every step; the next step clears them. */
export function selectEvents(world: WorldReader): readonly GameEvent[] {
  return world.singleton(Events).list;
}

export interface SelectionView {
  readonly entity: Entity;
  /** The entity's Position, in tiles. */
  readonly x: number;
  readonly y: number;
  /** `Tower.range` in tiles; null for an entity without `Tower`. */
  readonly range: number | null;
  /** The selected tower's record and numbers; null for an entity without `Tower`. */
  readonly stats: TowerStatsView | null;
  /** The selected enemy's type and current numbers; null for an entity without `Enemy`. */
  readonly enemy: EnemyView | null;
  /** The selected deposit; null for an entity without `Deposit`. */
  readonly deposit: DepositView | null;
  /** The selected mine; null for an entity without `Extractor`. */
  readonly mine: MineView | null;
}

export interface DepositView {
  readonly resource: ResourceType;
  /** True while an extractor stands on the deposit's tile. */
  readonly mined: boolean;
}

export interface MineView {
  readonly resource: ResourceType;
  /** Per payout. */
  readonly amount: number;
  readonly secondsPerPayout: number;
}

export interface EnemyView {
  /** The `ENEMY_TYPES` key; the UI turns it into a display name. */
  readonly type: EnemyTypeName;
  readonly health: number;
  readonly maxHealth: number;
  /** Armour left and its most; both 0 for an enemy without armour. */
  readonly armour: number;
  readonly maxArmour: number;
  /** Corrosion left in seconds; null when not corroded (see `docs/architecture/sim.md`, "Status effects"). */
  readonly corrodedSeconds: number | null;
  readonly tilesPerSecond: number;
}

export interface TowerStatsView {
  readonly kills: number;
  /** Armour and health actually removed, overkill excluded. */
  readonly damageDealt: number;
  /** Per hit. */
  readonly damage: number;
  /**
   * What one hit takes off an uncorroded enemy's armour while it has enough left (see `docs/architecture/sim.md`,
   * "Armour"): the full damage when `onHit` corrodes.
   */
  readonly armourDamage: number;
  /** The status its hits apply; null for none. */
  readonly onHit: HitStatus | null;
  readonly shotsPerSecond: number;
  /** In tiles. */
  readonly range: number;
  /** True for the tower the game starts with, false for every tower the player builds. */
  readonly starter: boolean;
  /** Its tower type: its tier's `type`. */
  readonly type: TowerTypeName;
  /** How it picks a target. */
  readonly targeting: TargetRule;
  /** Its row in `TOWER_TIERS`. */
  readonly tier: TowerTierId;
  /** That row's level: 1 for a tower as built. */
  readonly level: TowerTier['level'];
  /** One per tier it can upgrade to next (every row whose `from` is its tier); empty at the top tier. */
  readonly upgrades: readonly UpgradeView[];
}

/** An upgrade the selected tower is offered, with what it would get. The numbers come from `tierStats`. */
export interface UpgradeView {
  readonly to: TowerTierId;
  readonly level: TowerTier['level'];
  /** Gold. */
  readonly cost: number;
  /** Per hit. */
  readonly damage: number;
  /** What one hit would take off an uncorroded enemy's armour while it has enough left, as `TowerStatsView.armourDamage`. */
  readonly armourDamage: number;
  /** The status its hits would apply, as `TowerStatsView.onHit`. */
  readonly onHit: HitStatus | null;
  readonly shotsPerSecond: number;
  /** In tiles. */
  readonly range: number;
  /** `checkUpgrade` now, so the panel disables exactly what the sim would refuse. */
  readonly check: UpgradeCheck;
}

/** The selected entity, or null when nothing is selected or the selected entity is no longer `Selectable` (or gone). */
export function selectSelection(world: WorldReader): SelectionView | null {
  const { entity } = world.singleton(Selection);
  if (entity === null || !world.has(entity, Selectable)) return null;
  const position = world.get(entity, Position);
  if (position === undefined) return null;
  const tower = world.get(entity, Tower);
  return {
    entity,
    x: position.x,
    y: position.y,
    range: tower?.range ?? null,
    stats: tower === undefined ? null : towerStats(world, entity, tower),
    enemy: enemyView(world, entity),
    deposit: depositView(world, entity, position),
    mine: mineView(world, entity),
  };
}

function depositView(world: WorldReader, entity: Entity, position: Point): DepositView | null {
  const deposit = world.get(entity, Deposit);
  if (deposit === undefined) return null;
  return { resource: deposit.resource, mined: hasExtractor(world, tileOf(position)) };
}

function mineView(world: WorldReader, entity: Entity): MineView | null {
  const extractor = world.get(entity, Extractor);
  if (extractor === undefined) return null;
  return { resource: extractor.resource, amount: extractor.amount, secondsPerPayout: extractor.intervalTicks / TICK_RATE };
}

/** An enemy without `Health` or `Speed` (never one the game builds) reads as 0, as does one without `Armour`'s armour. */
function enemyView(world: WorldReader, entity: Entity): EnemyView | null {
  const enemy = world.get(entity, Enemy);
  if (enemy === undefined) return null;
  const health = world.get(entity, Health);
  const armour = world.get(entity, Armour);
  return {
    type: enemy.type,
    health: health?.current ?? 0,
    maxHealth: health?.max ?? 0,
    armour: armour?.current ?? 0,
    maxArmour: armour?.max ?? 0,
    corrodedSeconds: corrodedSeconds(world, entity),
    tilesPerSecond: world.get(entity, Speed)?.tilesPerSecond ?? 0,
  };
}

/** Corrosion left on `entity` in seconds, or null when it has none active. */
function corrodedSeconds(world: WorldReader, entity: Entity): number | null {
  const slot = world.get(entity, StatusEffects)?.corroded;
  const { tick } = world.singleton(Time);
  if (slot === undefined || !isActive(slot, tick)) return null;
  return (slot.untilTick - tick) / TICK_RATE;
}

/** A tower without `TowerStats` (never one the game builds) reads as having done nothing yet. */
function towerStats(world: WorldReader, entity: Entity, tower: TowerData): TowerStatsView {
  const { kills, damageDealt } = world.get(entity, TowerStats) ?? { kills: 0, damageDealt: 0 };
  return {
    kills,
    damageDealt,
    damage: tower.damage,
    armourDamage: hitArmourDamage(tower.damage, tower.onHit),
    onHit: tower.onHit,
    shotsPerSecond: TICK_RATE / tower.fireIntervalTicks,
    range: tower.range,
    starter: world.has(entity, Starter),
    type: TOWER_TIERS[tower.tier].type,
    targeting: tower.targeting,
    tier: tower.tier,
    level: TOWER_TIERS[tower.tier].level,
    upgrades: upgradeViews(world, entity, tower.tier),
  };
}

function upgradeViews(world: WorldReader, entity: Entity, from: TowerTierId): UpgradeView[] {
  const rows: readonly TowerTier[] = Object.values(TOWER_TIERS);
  return rows
    .filter((row) => row.from === from)
    .map((row) => {
      const stats = tierStats(row.id);
      return {
        to: row.id,
        level: row.level,
        cost: row.cost,
        damage: stats.damage,
        armourDamage: hitArmourDamage(stats.damage, stats.onHit),
        onHit: stats.onHit,
        shotsPerSecond: TICK_RATE / stats.fireIntervalTicks,
        range: stats.range,
        check: checkUpgrade(world, entity, row.id),
      };
    });
}

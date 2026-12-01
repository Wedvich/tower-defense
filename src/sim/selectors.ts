import { TICK_RATE, type EnemyTypeName, type Point, type ResourceType } from './config.ts';
import { Deposit, Enemy, Extractor, Health, Landing, Position, Selectable, Speed, Tower, TowerStats, type TowerData } from './components.ts';
import type { Entity, WorldReader } from './ecs/world.ts';
import type { GameEvent } from './events.ts';
import { Build, Events, GameState, Path, Selection, Spawner, Time } from './singletons.ts';
import { hasExtractor } from './utils/mine.ts';
import { pathTiles } from './utils/path.ts';
import { BUILDS, checkPlacement, tileOf, type BuildKind, type PlacementCheck } from './utils/placement.ts';
import { BASIC_TOWER } from './utils/tower.ts';
import { canCallWave, inBreak } from './utils/wave.ts';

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
  readonly lives: number;
  readonly kills: number;
  readonly leaks: number;
}

export function selectHud(world: WorldReader): Hud {
  const { lives, kills, leaks } = world.singleton(GameState);
  return { ...selectClock(world), lives, kills, leaks, ...selectGold(world), ...selectWave(world) };
}

export interface WaveView {
  /** The current wave's number, counting from 1; 0 before the first spawn. */
  readonly wave: number;
  /** `'break'` from a wave's last spawn until the next wave starts; `'spawning'` otherwise, including before wave 1. */
  readonly wavePhase: 'spawning' | 'break';
  /** Game seconds until the next wave starts (ticks left / `TICK_RATE`); 0 while spawning. Round up for display. */
  readonly breakSecondsLeft: number;
  /** Whether a `callWave` now would bring the next wave forward. */
  readonly canCallWave: boolean;
}

function selectWave(world: WorldReader): WaveView {
  const spawner = world.singleton(Spawner);
  const { tick } = world.singleton(Time);
  const next = spawner.nextSpawnTick;
  const breaking = next !== null && inBreak(spawner);
  return {
    wave: spawner.wave,
    wavePhase: breaking ? 'break' : 'spawning',
    breakSecondsLeft: breaking ? (next - tick) / TICK_RATE : 0,
    canCallWave: canCallWave(spawner, tick),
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
  /** A placed tower whose landing hasn't started (placed while paused), and its tile; what `cancelTower` takes. */
  readonly pending: { readonly entity: Entity; readonly tile: Point } | null;
}

/** What building `kind` makes and costs, with the gold and any pending tower. */
export function selectBuild(world: WorldReader, kind: BuildKind = 'tower'): BuildView {
  const { assetId, range, cost } = BUILDS[kind];
  return { ...selectGold(world), assetId, range, cost, pending: selectPending(world) };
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
export function selectPlacement(world: WorldReader, tile: Point, kind: BuildKind = 'tower'): PlacementCheck {
  return checkPlacement(world, tile, kind);
}

export interface PathView {
  /** In walking order. */
  readonly waypoints: readonly Point[];
  /** Integer tile coordinates the path covers; tile `(x, y)` spans `[x, x+1) × [y, y+1)`. */
  readonly tiles: readonly Point[];
}

/** Computes tiles on every call; read it when the path changes, not every frame. */
export function selectPath(world: WorldReader): PathView {
  const waypoints = world.singleton(Path).waypoints.map(({ x, y }) => ({ x, y }));
  return { waypoints, tiles: pathTiles(waypoints) };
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
  readonly tilesPerSecond: number;
}

export interface TowerStatsView {
  readonly kills: number;
  /** Health actually removed, overkill excluded. */
  readonly damageDealt: number;
  /** Per hit. */
  readonly damage: number;
  readonly shotsPerSecond: number;
  /** In tiles. */
  readonly range: number;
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

/** An enemy without `Health` or `Speed` (never one the game builds) reads as 0. */
function enemyView(world: WorldReader, entity: Entity): EnemyView | null {
  const enemy = world.get(entity, Enemy);
  if (enemy === undefined) return null;
  const health = world.get(entity, Health);
  return {
    type: enemy.type,
    health: health?.current ?? 0,
    maxHealth: health?.max ?? 0,
    tilesPerSecond: world.get(entity, Speed)?.tilesPerSecond ?? 0,
  };
}

/** A tower without `TowerStats` (never one the game builds) reads as having done nothing yet. */
function towerStats(world: WorldReader, entity: Entity, tower: TowerData): TowerStatsView {
  const { kills, damageDealt } = world.get(entity, TowerStats) ?? { kills: 0, damageDealt: 0 };
  return { kills, damageDealt, damage: tower.damage, shotsPerSecond: TICK_RATE / tower.fireIntervalTicks, range: tower.range };
}

import type { Point } from './config.ts';
import { Landing, Position, Selectable, Tower } from './components.ts';
import type { Entity, WorldReader } from './ecs/world.ts';
import type { GameEvent } from './events.ts';
import { Build, Events, GameState, Path, Selection, Time } from './singletons.ts';
import { pathTiles } from './utils/path.ts';
import { checkPlacement, tileOf, type PlacementCheck } from './utils/placement.ts';
import { BASIC_TOWER } from './utils/tower.ts';

export interface Clock {
  readonly tick: number;
  readonly paused: boolean;
  readonly speed: number;
}

export function selectClock(world: WorldReader): Clock {
  const { tick, paused, speed } = world.singleton(Time);
  return { tick, paused, speed };
}

export interface Hud extends Clock {
  readonly lives: number;
  readonly kills: number;
  readonly leaks: number;
  readonly towersLeft: number;
}

export function selectHud(world: WorldReader): Hud {
  const { lives, kills, leaks } = world.singleton(GameState);
  const { towersLeft } = world.singleton(Build);
  return { ...selectClock(world), lives, kills, leaks, towersLeft };
}

export interface BuildView {
  readonly towersLeft: number;
  /** What placing builds: the ghost draws this asset, and the range preview uses `range`. */
  readonly assetId: string;
  readonly range: number;
  /** A placed tower whose landing hasn't started (placed while paused), and its tile; what `cancelTower` takes. */
  readonly pending: { readonly entity: Entity; readonly tile: Point } | null;
}

export function selectBuild(world: WorldReader): BuildView {
  const { towersLeft } = world.singleton(Build);
  return { towersLeft, assetId: BASIC_TOWER.assetId, range: BASIC_TOWER.range, pending: selectPending(world) };
}

function selectPending(world: WorldReader): BuildView['pending'] {
  for (const [entity, landing, position] of world.query(Landing, Position)) {
    if (landing.elapsedTicks === 0) return { entity, tile: tileOf(position) };
  }
  return null;
}

/** Whether a tower may be built on integer `tile`, by the same rule `placeTower` enforces. Cheap enough to call once per frame. */
export function selectPlacement(world: WorldReader, tile: Point): PlacementCheck {
  return checkPlacement(world, tile);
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
}

/** The selected entity, or null when nothing is selected or the selected entity is no longer `Selectable` (or gone). */
export function selectSelection(world: WorldReader): SelectionView | null {
  const { entity } = world.singleton(Selection);
  if (entity === null || !world.has(entity, Selectable)) return null;
  const position = world.get(entity, Position);
  if (position === undefined) return null;
  const range = world.get(entity, Tower)?.range ?? null;
  return { entity, x: position.x, y: position.y, range };
}

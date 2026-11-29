import type { Point } from './config.ts';
import type { WorldReader } from './ecs/world.ts';
import type { GameEvent } from './events.ts';
import { Events, GameState, Path, Time } from './singletons.ts';
import { pathTiles } from './utils/path.ts';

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
}

export function selectHud(world: WorldReader): Hud {
  const { lives, kills, leaks } = world.singleton(GameState);
  return { ...selectClock(world), lives, kills, leaks };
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

import type { Command } from './commands.ts';
import { defineSingleton, type Entity } from './ecs/world.ts';
import { PATH_WAYPOINTS, STARTING_GOLD, STARTING_LIVES, type GameSpeed } from './config.ts';
import type { GameEvent } from './events.ts';
import { buildPath, type PathGeometry } from './utils/path.ts';
import type { RngState } from './utils/random.ts';

export type TimeData = { tick: number; speed: GameSpeed; paused: boolean };
export const Time = defineSingleton<TimeData>('Time', () => ({ tick: 0, speed: 1, paused: false }));

/** Seeded by `createWorld`; draw from it with the functions in utils/random.ts. */
export const Rng = defineSingleton<RngState>('Rng', () => ({ seed: 0, state: 0 }));

export type CommandsData = { queue: Command[] };
export const Commands = defineSingleton<CommandsData>('Commands', () => ({ queue: [] }));

export type EventsData = { list: GameEvent[] };
export const Events = defineSingleton<EventsData>('Events', () => ({ list: [] }));

export type GameStateData = { lives: number; kills: number; leaks: number };
export const GameState = defineSingleton<GameStateData>('GameState', () => ({
  lives: STARTING_LIVES,
  kills: 0,
  leaks: 0,
}));

/** The enemy path with its geometry, built once per world. Query it with the functions in utils/path.ts. */
export type PathData = PathGeometry;
export const Path = defineSingleton<PathData>('Path', () => buildPath(PATH_WAYPOINTS.map(({ x, y }) => ({ x, y }))));

/**
 * `nextSpawnTick` null means no spawning: an empty world stays empty until `setupGame` starts the spawner. `spawned`
 * counts enemies spawned so far, which picks each one's type; a new world starts it from 0.
 */
export type SpawnerData = { nextSpawnTick: number | null; spawned: number };
export const Spawner = defineSingleton<SpawnerData>('Spawner', () => ({ nextSpawnTick: null, spawned: 0 }));

/**
 * A hit `ProjectileMovement` recorded. `source` is the tower credited with it (`Projectile.source`); it may be gone.
 * `x, y`: where the bolt first touched the target's body; `height`: the bolt's height there.
 */
export type PendingHit = { source: Entity; target: Entity; damage: number; x: number; y: number; height: number };

/** Hits `ProjectileMovement` recorded this tick; `ApplyDamage` applies and clears them. */
export type PendingHitsData = { list: PendingHit[] };
export const PendingHits = defineSingleton<PendingHitsData>('PendingHits', () => ({ list: [] }));

/**
 * The entity the player selected, or null. `select` only stores an entity with `Selectable`; readers still check it,
 * since the entity can lose the tag or be destroyed later. Entity ids are never reused, so a stale id stays stale.
 */
export type SelectionData = { entity: Entity | null };
export const Selection = defineSingleton<SelectionData>('Selection', () => ({ entity: null }));

/** The player's gold: placing a tower spends it, kills pay it. A new world starts with `STARTING_GOLD`, so restart resets it. */
export type BuildData = { gold: number };
export const Build = defineSingleton<BuildData>('Build', () => ({ gold: STARTING_GOLD }));

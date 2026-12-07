import type { Command } from './commands.ts';
import type { HitStatus } from './components.ts';
import { defineSingleton, type Entity } from './ecs/world.ts';
import { STARTING_GOLD, STARTING_UNLOCKS, type GameSpeed, type UnlockId } from './config.ts';
import type { GameEvent } from './events.ts';
import { buildMap, type GameMapData } from './map/build.ts';
import { FIRST_MAP } from './map/first.ts';
import type { RngState } from './utils/random.ts';

export type TimeData = { tick: number; speed: GameSpeed; paused: boolean };
export const Time = defineSingleton<TimeData>('Time', () => ({ tick: 0, speed: 1, paused: false }));

/** Seeded by `createWorld`; draw from it with the functions in utils/random.ts. */
export const Rng = defineSingleton<RngState>('Rng', () => ({ seed: 0, state: 0 }));

export type CommandsData = { queue: Command[] };
export const Commands = defineSingleton<CommandsData>('Commands', () => ({ queue: [] }));

export type EventsData = { list: GameEvent[] };
export const Events = defineSingleton<EventsData>('Events', () => ({ list: [] }));

export type GameStateData = { kills: number; leaks: number };
export const GameState = defineSingleton<GameStateData>('GameState', () => ({
  kills: 0,
  leaks: 0,
}));

/**
 * The volcano's meter (#438): leaks fill it, and `fillVolcano` (utils/volcano.ts) erupts it. `eruptions` counts them;
 * the next threshold follows from it (`eruptionThreshold`), so it isn't stored.
 */
export type VolcanoData = { fill: number; eruptions: number };
export const Volcano = defineSingleton<VolcanoData>('Volcano', () => ({ fill: 0, eruptions: 0 }));

/**
 * The static map: size, terrain, regions, lanes and deposits in world tiles, built once per world and never changed.
 * Query it with the helpers in map/query.ts, and walk its lanes through utils/lane.ts.
 */
export const GameMap = defineSingleton<GameMapData>('GameMap', () => buildMap(FIRST_MAP));

/**
 * The spawner and its waves (#274). `nextSpawnTick` null means no spawn is due: in wave 0, an empty world stays empty
 * until `setupGame` starts the spawner; after a wave's last spawn, the break waits for the field to clear (#568).
 * Otherwise it is the tick of the next spawn: within a wave, or after a break, the next wave's first. `spawned` counts enemies spawned so far across all waves, which picks each one's type; a new world starts it
 * from 0. `wave` is the current wave's number, 0 before the first spawn; `leftInWave` is how many of its enemies are
 * still to spawn, so 0 means a break.
 */
export type SpawnerData = { nextSpawnTick: number | null; spawned: number; wave: number; leftInWave: number };
export const Spawner = defineSingleton<SpawnerData>('Spawner', () => ({ nextSpawnTick: null, spawned: 0, wave: 0, leftInWave: 0 }));

/**
 * A hit `ProjectileMovement` recorded. `source` is the tower credited with it (`Projectile.source`); it may be gone.
 * `damage` and `onHit` are the projectile's. `x, y`: where the bolt first touched the target's body; `height`: the bolt's height there.
 */
export type PendingHit = { source: Entity; target: Entity; damage: number; onHit: HitStatus | null; x: number; y: number; height: number };

/** Hits `ProjectileMovement` recorded this tick; `ApplyDamage` applies and clears them. */
export type PendingHitsData = { list: PendingHit[] };
export const PendingHits = defineSingleton<PendingHitsData>('PendingHits', () => ({ list: [] }));

/**
 * The entity the player selected, or null. `select` only stores an entity with `Selectable`; readers still check it,
 * since the entity can lose the tag or be destroyed later. Entity ids are never reused, so a stale id stays stale.
 */
export type SelectionData = { entity: Entity | null };
export const Selection = defineSingleton<SelectionData>('Selection', () => ({ entity: null }));

/**
 * Which regions the player has unlocked, indexed like `GameMap.regions`. `createWorld` (and a test's `useMap`) set it
 * from the map with `startRegions`: only the start region. Change it only through `unlockRegion` (utils/regions.ts).
 */
export type RegionsData = { unlocked: boolean[] };
export const Regions = defineSingleton<RegionsData>('Regions', () => ({ unlocked: [] }));

/** The player's gold: placing a tower spends it, kills pay it. A new world starts with `STARTING_GOLD`, so restart resets it. */
export type BuildData = { gold: number };
export const Build = defineSingleton<BuildData>('Build', () => ({ gold: STARTING_GOLD }));

/**
 * What the player has unlocked: the tiers they may buy. A new world starts with `STARTING_UNLOCKS`, so restart resets
 * it. Read it only through `hasUnlock` (utils/unlocks.ts), the one gate on a tier.
 */
export type UnlocksData = { granted: UnlockId[] };
export const Unlocks = defineSingleton<UnlocksData>('Unlocks', () => ({ granted: [...STARTING_UNLOCKS] }));

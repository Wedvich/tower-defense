import type { Command } from './commands.ts';
import { defineSingleton } from './ecs/world.ts';
import type { GameSpeed } from './config.ts';
import type { GameEvent } from './events.ts';
import type { RngState } from './utils/random.ts';

export type TimeData = { tick: number; speed: GameSpeed; paused: boolean };
export const Time = defineSingleton<TimeData>('Time', () => ({ tick: 0, speed: 1, paused: false }));

/** Seeded by `createWorld`; draw from it with the functions in utils/random.ts. */
export const Rng = defineSingleton<RngState>('Rng', () => ({ seed: 0, state: 0 }));

export type CommandsData = { queue: Command[] };
export const Commands = defineSingleton<CommandsData>('Commands', () => ({ queue: [] }));

export type EventsData = { list: GameEvent[] };
export const Events = defineSingleton<EventsData>('Events', () => ({ list: [] }));

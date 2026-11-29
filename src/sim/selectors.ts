import type { WorldReader } from './ecs/world.ts';
import type { GameEvent } from './events.ts';
import { Events, Time } from './singletons.ts';

export interface Clock {
  readonly tick: number;
  readonly paused: boolean;
  readonly speed: number;
}

export function selectClock(world: WorldReader): Clock {
  const { tick, paused, speed } = world.singleton(Time);
  return { tick, paused, speed };
}

export type Hud = Clock;

export function selectHud(world: WorldReader): Hud {
  return selectClock(world);
}

/** Events from the most recent step. Read after every step; the next step clears them. */
export function selectEvents(world: WorldReader): readonly GameEvent[] {
  return world.singleton(Events).list;
}

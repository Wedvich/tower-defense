import { defineSystem } from '../ecs/world.ts';
import { Events } from '../singletons.ts';

/** Drops last tick's events. Runs even while paused, so a paused step never re-delivers them. */
export const ClearEvents = defineSystem('ClearEvents', (world) => {
  world.singleton(Events).list.length = 0;
});

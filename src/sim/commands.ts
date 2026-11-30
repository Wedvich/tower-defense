import type { Entity, World } from './ecs/world.ts';
import { Commands } from './singletons.ts';

/**
 * Player intents. The UI's only way to change the simulation. A command that acts on an entity names it;
 * none means "the selected one", so a replay never depends on the selection. `select` with null deselects.
 */
export type Command =
  | { type: 'togglePause' }
  | { type: 'setSpeed'; speed: number }
  | { type: 'select'; entity: Entity | null };

/** Queues a command; `ApplyCommands` handles it at the start of the next tick. */
export function enqueueCommand(world: World, command: Command): void {
  world.singleton(Commands).queue.push(command);
}

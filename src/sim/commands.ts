import type { World } from './ecs/world.ts';
import { Commands } from './singletons.ts';

/** Player intents. The UI's only way to change the simulation. */
export type Command = { type: 'togglePause' } | { type: 'setSpeed'; speed: number };

/** Queues a command; `ApplyCommands` handles it at the start of the next tick. */
export function enqueueCommand(world: World, command: Command): void {
  world.singleton(Commands).queue.push(command);
}

import type { Entity, World } from './ecs/world.ts';
import { Commands } from './singletons.ts';

/**
 * Player intents. The UI's only way to change the simulation. A command that acts on an entity names it.
 * No command means "the selected one", so a replay never depends on the selection. `select` with null deselects.
 * `placeTower` takes integer tile coordinates; the tower stands at the tile's centre.
 */
export type Command =
  | { type: 'togglePause' }
  | { type: 'setSpeed'; speed: number }
  | { type: 'select'; entity: Entity | null }
  | { type: 'placeTower'; x: number; y: number };

/** Queues a command; `ApplyCommands` handles it in the next step, paused or not. */
export function enqueueCommand(world: World, command: Command): void {
  world.singleton(Commands).queue.push(command);
}

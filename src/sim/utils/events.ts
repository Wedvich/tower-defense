import type { World } from '../ecs/world.ts';
import type { GameEvent } from '../events.ts';
import { Events } from '../singletons.ts';

export function emitEvent(world: World, event: GameEvent): void {
  world.singleton(Events).list.push(event);
}

import { Extractor, Position } from '../components.ts';
import type { ResourceType } from '../config.ts';
import { defineSystem, type World } from '../ecs/world.ts';
import { Build, Time } from '../singletons.ts';
import { emitEvent } from '../utils/events.ts';

/** Adds `amount` of `resource` to the player's stock. Gold is the only stock today; a new resource adds a case here. */
function stock(world: World, resource: ResourceType, amount: number): void {
  switch (resource) {
    case 'gold':
      world.singleton(Build).gold += amount;
      break;
  }
}

/**
 * Pays out every extractor whose `nextPayoutTick` has come, and schedules its next payout one interval on. Counts
 * gameplay ticks only, so it holds while paused and speeds up with the game.
 */
export const Extraction = defineSystem('Extraction', (world) => {
  const { tick } = world.singleton(Time);
  for (const [entity, extractor, position] of world.query(Extractor, Position)) {
    if (tick < extractor.nextPayoutTick) continue;
    extractor.nextPayoutTick += extractor.intervalTicks;
    stock(world, extractor.resource, extractor.amount);
    emitEvent(world, {
      type: 'resourceProduced',
      entity,
      resource: extractor.resource,
      amount: extractor.amount,
      x: position.x,
      y: position.y,
      tick,
    });
  }
});

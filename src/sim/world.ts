import { World } from './ecs/world.ts';
import { Build, Commands, Events, GameMap, GameState, PendingHits, Regions, Rng, Selection, Spawner, Time, Unlocks } from './singletons.ts';
import { ALWAYS_SYSTEMS, GAMEPLAY_SYSTEMS } from './systems/order.ts';
import { createRngState } from './utils/random.ts';
import { startRegions } from './utils/regions.ts';

export interface CreateWorldOptions {
  /** Integer RNG seed; taken modulo 2^32. */
  readonly seed: number;
}

/** An empty world with its core singletons. Add content with `setupGame` or, in tests, the immediate API. */
export function createWorld({ seed }: CreateWorldOptions): World {
  const world = new World();
  Object.assign(world.singleton(Rng), createRngState(seed));
  world.singleton(Time);
  world.singleton(Commands);
  world.singleton(Events);
  world.singleton(GameState);
  Object.assign(world.singleton(Regions), startRegions(world.singleton(GameMap)));
  world.singleton(Spawner);
  world.singleton(PendingHits);
  world.singleton(Selection);
  world.singleton(Build);
  world.singleton(Unlocks);
  return world;
}

/**
 * Runs one step: ALWAYS_SYSTEMS, then GAMEPLAY_SYSTEMS unless the game was paused when the step
 * began, then the deferred changes. A paused step applies commands but does not advance the tick.
 * Pause and resume take effect from the next step, so a resuming step never advances the tick and
 * the driver can carry on from the pose it held (#53).
 */
export function step(world: World): void {
  const paused = world.singleton(Time).paused;
  world.runSystems(ALWAYS_SYSTEMS);
  if (!paused) world.runSystems(GAMEPLAY_SYSTEMS);
  world.applyDeferred();
}

/** The whole world as JSON, with keys and entities in a stable order. */
export function serialize(world: World): string {
  return JSON.stringify(world);
}

import { createWorld, Deposit, enqueueCommand, inFog, Position, selectHud, setupGame, step, type World } from '../../src/sim/index.ts';
import { field } from './startMap.ts';

/** What the built game builds, and the tick it queues each build on; the step after applies it. */
const BUILDS = [
  { tick: 2_000, build: 'mine' },
  // Beside the west lane's last leg and beside its entrance to the start region (#448).
  { tick: 6_000, build: { x: 7, y: 11 } },
  { tick: 12_000, build: { x: 1, y: 14 } },
] as const;

/**
 * Seed `seed`'s game with a mine on the start region's deposit at tick 2,000 and two more towers at ticks 6,000 and 12,000: the
 * built game of `same-game.test.ts` (#286). `stepTo` steps it to a tick, queueing each build on its tick on the way, and
 * calls `afterStep` after every step.
 */
export function builtGame(seed: number): { world: World; stepTo: (tick: number, afterStep?: () => void) => void } {
  const world = createWorld({ seed });
  setupGame(world);
  const [deposit] = [...world.query(Deposit, Position)].filter(([, , position]) => !inFog(world, position));
  if (deposit === undefined) throw new Error('no deposit out of the fog');
  const [, , site] = deposit;
  const stepTo = (tick: number, afterStep?: () => void): void => {
    while (selectHud(world).tick < tick) {
      const now = selectHud(world).tick;
      for (const { tick: buildTick, build } of BUILDS) {
        if (buildTick !== now) continue;
        if (build === 'mine') enqueueCommand(world, { type: 'placeMine', x: Math.floor(site.x), y: Math.floor(site.y) });
        else enqueueCommand(world, { type: 'placeTower', ...field(world, build) });
      }
      step(world);
      afterStep?.();
    }
  };
  return { world, stepTo };
}

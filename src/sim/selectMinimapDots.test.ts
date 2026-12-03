import { describe, expect, it } from 'vitest';
import { enqueueCommand } from './commands.ts';
import { Deposit, Enemy, Extractor, Position, Projectile, Tower } from './components.ts';
import type { World } from './ecs/world.ts';
import { MINIMAP_DOT_KINDS, selectMinimapDots, type MinimapDotKind } from './selectors.ts';
import { setupGame } from './setup.ts';
import { START_DEPOSITS } from './systems/testing.ts';
import { createWorld, step } from './world.ts';
import { LONG_TEST_TIMEOUT_MS } from '../../tests/support/timeouts.ts';

/** Seed-1 game with the starting tower and a gold mine. */
function gameWithAllKinds(): World {
  const world = createWorld({ seed: 1 });
  setupGame(world);
  const [deposit] = START_DEPOSITS;
  if (deposit === undefined) throw new Error('the map has no deposit');
  enqueueCommand(world, { type: 'placeMine', ...deposit.tile });
  step(world);
  return world;
}

/** The dots `out` holds, as sorted `x,y,kind` strings. */
function dotsIn(out: readonly number[], count: number): string[] {
  const dots: string[] = [];
  for (let i = 0; i < count * 3; i += 3) dots.push(`${out[i]},${out[i + 1]},${out[i + 2]}`);
  return dots.sort();
}

/** What the dots should be, read straight from the world. */
function expectedDots(world: World): string[] {
  const { enemy, tower, mine } = MINIMAP_DOT_KINDS;
  return [
    ...[...world.query(Enemy, Position)].map(([, , { x, y }]) => `${x},${y},${enemy}`),
    ...[...world.query(Tower, Position)].map(([, , { x, y }]) => `${x},${y},${tower}`),
    ...[...world.query(Extractor, Position)].map(([, , { x, y }]) => `${x},${y},${mine}`),
  ].sort();
}

function countOf(out: readonly number[], count: number, kind: MinimapDotKind): number {
  let n = 0;
  for (let i = 2; i < count * 3; i += 3) if (out[i] === kind) n++;
  return n;
}

describe('selectMinimapDots', () => {
  it('lists every live enemy, tower and mine once at its position, and no deposit or projectile', () => {
    const world = gameWithAllKinds();
    // Until the tower has fired at the first wave, so a projectile is in flight.
    let ticks = 0;
    while ([...world.query(Projectile)].length === 0 && ticks++ < 10_000) step(world);

    const enemies = [...world.query(Enemy)].length;
    const towers = [...world.query(Tower)].length;
    expect(enemies).toBeGreaterThan(0);
    expect(towers).toBe(1);
    expect([...world.query(Deposit)].length).toBeGreaterThan(0);
    const out: number[] = [];
    const count = selectMinimapDots(world, out);

    expect(countOf(out, count, MINIMAP_DOT_KINDS.enemy)).toBe(enemies);
    expect(countOf(out, count, MINIMAP_DOT_KINDS.tower)).toBe(towers);
    expect(countOf(out, count, MINIMAP_DOT_KINDS.mine)).toBe(1);
    expect(count).toBe(enemies + towers + 1);
    expect(dotsIn(out, count)).toEqual(expectedDots(world));
  });

  it('writes into the same array every tick, reading right as the count grows and shrinks', () => {
    const world = gameWithAllKinds();
    const out: number[] = [];
    const before = out;
    let previous = 0;
    let shrank = false;
    let grew = false;
    for (let i = 0; i < 6_000; i++) {
      step(world);
      const count = selectMinimapDots(world, out);
      expect(dotsIn(out, count)).toEqual(expectedDots(world));
      if (count < previous) shrank = true;
      if (count > previous) grew = true;
      previous = count;
    }
    expect(out).toBe(before);
    expect(shrank).toBe(true);
    expect(grew).toBe(true);
  }, LONG_TEST_TIMEOUT_MS);

  it('writes nothing for an empty world and leaves the rest of the buffer alone', () => {
    const world = createWorld({ seed: 1 });
    const out = [7, 7, 7];
    expect(selectMinimapDots(world, out)).toBe(0);
    expect(out).toEqual([7, 7, 7]);
  });
});

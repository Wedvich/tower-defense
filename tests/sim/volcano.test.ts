import { describe, expect, it } from 'vitest';
import { createWorld, selectEvents, selectHud, selectVolcano, setupGame, step, type GameEvent, type World } from '../../src/sim/index.ts';
import { builtGame } from './builtGame.ts';
import { field } from './startMap.ts';
import { LONG_TEST_TIMEOUT_MS } from '../support/timeouts.ts';

// The volcano's first eruptions on seed 1 (#444, design #439 §2): each leak adds its type's fill to the meter, and the
// meter erupts on reaching its threshold, 20, then 25, then 31, keeping the excess. Since #448 `FIRST_MAP` has a crater,
// so every eruption happens at its centre, (30.5, 30.5) in world tiles.
const SEED = 1;

type Eruption = Extract<GameEvent, { type: 'volcanoErupted' }>;
/** One eruption and the state right after its tick. */
type Seen = { event: Eruption; leaks: number; meter: { fill: number; threshold: number; eruptions: number } };

/** Steps until `count` eruptions have happened, or `ticks` have passed, and returns them. */
function eruptions(world: World, count: number, stepOnce: () => void, ticks: number): Seen[] {
  const seen: Seen[] = [];
  for (let i = 0; i < ticks && seen.length < count; i++) {
    stepOnce();
    for (const event of selectEvents(world)) {
      if (event.type !== 'volcanoErupted') continue;
      const { fill, threshold, eruptions: erupted } = selectVolcano(world);
      seen.push({ event, leaks: selectHud(world).leaks, meter: { fill, threshold, eruptions: erupted } });
    }
  }
  return seen;
}

describe('the volcano on seed 1 (#444)', () => {
  it('first erupts on tick 6,340 in an untouched game, then needs 25 and 31, each reached exactly', () => {
    const world = createWorld({ seed: SEED });
    setupGame(world);
    const crater = field(world, { x: 10.5, y: 10.5 });
    expect(selectVolcano(world)).toEqual({ crater, fill: 0, threshold: 20, eruptions: 0 });

    const seen = eruptions(world, 3, () => step(world), 36_000);

    // The first leak comes on tick 2,920 (wave 2's last grunt, #448); the 16th, a grunt at 19 fill, sets off the first eruption.
    expect(seen).toEqual([
      {
        event: { type: 'volcanoErupted', eruption: 1, threshold: 20, ...crater, tick: 6_340 },
        leaks: 16,
        meter: { fill: 0, threshold: 25, eruptions: 1 },
      },
      {
        event: { type: 'volcanoErupted', eruption: 2, threshold: 25, ...crater, tick: 10_938 },
        leaks: 37,
        meter: { fill: 0, threshold: 31, eruptions: 2 },
      },
      {
        event: { type: 'volcanoErupted', eruption: 3, threshold: 31, ...crater, tick: 16_185 },
        leaks: 64,
        meter: { fill: 0, threshold: 39, eruptions: 3 },
      },
    ]);
  }, LONG_TEST_TIMEOUT_MS);

  it('carries the excess over when a brute leaks at one short of the threshold, in the built game on seed 2', () => {
    // Seed 2, not 1: on the lanes to the crater (#448) seed 1's built game reaches each of its thresholds exactly, so it
    // no longer has the carry-over this test is about. Seed 2's first eruption has it.
    const { world, stepTo } = builtGame(2);
    const crater = field(world, { x: 10.5, y: 10.5 });
    const before: number[] = [];
    let fill = 0;
    // The fill on the tick before each eruption, to show what the leak that set it off added.
    const seen = eruptions(
      world,
      3,
      () => {
        const last = fill;
        stepTo(selectHud(world).tick + 1);
        fill = selectVolcano(world).fill;
        if (selectEvents(world).some(({ type }) => type === 'volcanoErupted')) before.push(last);
      },
      36_000,
    );

    // A brute (2) at 19 of 20 leaves 1 of 25; a grunt at 24 of 25 and another at 30 of 31 reach theirs exactly.
    expect(before).toEqual([19, 24, 30]);
    expect(seen).toEqual([
      {
        event: { type: 'volcanoErupted', eruption: 1, threshold: 20, ...crater, tick: 6_340 },
        leaks: 17,
        meter: { fill: 1, threshold: 25, eruptions: 1 },
      },
      {
        event: { type: 'volcanoErupted', eruption: 2, threshold: 25, ...crater, tick: 12_708 },
        leaks: 40,
        meter: { fill: 0, threshold: 31, eruptions: 2 },
      },
      {
        event: { type: 'volcanoErupted', eruption: 3, threshold: 31, ...crater, tick: 18_585 },
        leaks: 68,
        meter: { fill: 0, threshold: 39, eruptions: 3 },
      },
    ]);
  }, LONG_TEST_TIMEOUT_MS);
});

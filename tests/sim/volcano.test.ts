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
  it('first erupts on tick 11,540 in an untouched game, then needs 25 and 31, a brute carrying 1 over into each of the first two', () => {
    const world = createWorld({ seed: SEED });
    setupGame(world);
    const crater = field(world, { x: 10.5, y: 10.5 });
    expect(selectVolcano(world)).toEqual({ crater, fill: 0, threshold: 20, eruptions: 0 });

    const seen = eruptions(world, 3, () => step(world), 36_000);

    // Towers can't shoot into the fog (#455), so the first leak comes on tick 1,600 (a grunt of wave 1); the 17th, a brute
    // (2) at 19 fill, sets off the first eruption, and another at 24 the second. Before the fog the first leak came on
    // tick 2,920 and the first two eruptions, on ticks 6,340 and 10,938, were reached exactly. Since the break waits for a
    // clear field (#568) the same leaks come later: before it the eruptions came on ticks 6,250, 10,840 and 15,915.
    expect(seen).toEqual([
      {
        event: { type: 'volcanoErupted', eruption: 1, threshold: 20, ...crater, tick: 11_540 },
        leaks: 17,
        meter: { fill: 1, threshold: 25, eruptions: 1 },
      },
      {
        event: { type: 'volcanoErupted', eruption: 2, threshold: 25, ...crater, tick: 19_953 },
        leaks: 38,
        meter: { fill: 1, threshold: 31, eruptions: 2 },
      },
      {
        event: { type: 'volcanoErupted', eruption: 3, threshold: 31, ...crater, tick: 29_021 },
        leaks: 64,
        meter: { fill: 0, threshold: 39, eruptions: 3 },
      },
    ]);
  }, LONG_TEST_TIMEOUT_MS);

  it('carries the excess over when a brute leaks at one short of the threshold, in the built game on seed 2', () => {
    // Seed 2, not 1: on the lanes to the crater (#448) seed 1's built game reached each of its thresholds exactly, so it
    // no longer had the carry-over this test is about. Seed 2's third eruption has it (its first did until #568).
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
      72_000,
    );

    // A grunt at 19 of 20 and one at 24 of 25 reach theirs exactly; a brute (2) at 30 of 31 leaves 1 of 39. Before the
    // break waited for a clear field (#568), a brute at 19 carried 1 over into the second, and the eruptions came on
    // ticks 6,070, 12,528 and 18,378; before the fog (#455), on ticks 6,340, 12,708 and 18,585.
    expect(before).toEqual([19, 24, 30]);
    expect(seen).toEqual([
      {
        event: { type: 'volcanoErupted', eruption: 1, threshold: 20, ...crater, tick: 20_113 },
        leaks: 19,
        meter: { fill: 0, threshold: 25, eruptions: 1 },
      },
      {
        event: { type: 'volcanoErupted', eruption: 2, threshold: 25, ...crater, tick: 29_641 },
        leaks: 43,
        meter: { fill: 0, threshold: 31, eruptions: 2 },
      },
      {
        event: { type: 'volcanoErupted', eruption: 3, threshold: 31, ...crater, tick: 38_602 },
        leaks: 71,
        meter: { fill: 1, threshold: 39, eruptions: 3 },
      },
    ]);
  }, LONG_TEST_TIMEOUT_MS);
});

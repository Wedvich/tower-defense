import { describe, expect, it } from 'vitest';
import { createWorld, selectEvents, selectHud, selectVolcano, setupGame, step, type GameEvent, type World } from '../../src/sim/index.ts';
import { builtGame } from './builtGame.ts';
import { startLane } from './startMap.ts';
import { TEN_MINUTE_GAME_TIMEOUT_MS } from './timeouts.ts';

// The volcano's first eruptions on seed 1 (#444, design #439 §2): each leak adds its type's fill to the meter, and the
// meter erupts on reaching its threshold, 20, then 25, then 31, keeping the excess. No map has a crater yet, so an
// eruption happens at the exit of the leak that set it off.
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
  it('first erupts on tick 7,553 in an untouched game, then needs 25 and 31, each reached exactly', () => {
    const world = createWorld({ seed: SEED });
    setupGame(world);
    const exit = startLane(world).waypoints.at(-1);
    expect(selectVolcano(world)).toEqual({ crater: null, fill: 0, threshold: 20, eruptions: 0 });

    const seen = eruptions(world, 3, () => step(world), 36_000);

    // The first leak comes on tick 1,493 (the first brute); the 14th, a brute at 18 fill, sets off the first eruption.
    expect(seen).toEqual([
      {
        event: { type: 'volcanoErupted', eruption: 1, threshold: 20, x: exit?.x, y: exit?.y, tick: 7_553 },
        leaks: 14,
        meter: { fill: 0, threshold: 25, eruptions: 1 },
      },
      {
        event: { type: 'volcanoErupted', eruption: 2, threshold: 25, x: exit?.x, y: exit?.y, tick: 11_453 },
        leaks: 36,
        meter: { fill: 0, threshold: 31, eruptions: 2 },
      },
      {
        event: { type: 'volcanoErupted', eruption: 3, threshold: 31, x: exit?.x, y: exit?.y, tick: 15_863 },
        leaks: 63,
        meter: { fill: 0, threshold: 39, eruptions: 3 },
      },
    ]);
  }, TEN_MINUTE_GAME_TIMEOUT_MS);

  it('carries the excess over when a brute leaks at one short of the threshold, in the built game', () => {
    const { world, stepTo } = builtGame(SEED);
    const exit = startLane(world).waypoints.at(-1);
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

    // A brute (2) at 19 of 20 leaves 1 of 25, and again at 24 of 25 leaves 1 of 31; the third is reached exactly.
    expect(before).toEqual([19, 24, 30]);
    expect(seen).toEqual([
      {
        event: { type: 'volcanoErupted', eruption: 1, threshold: 20, x: exit?.x, y: exit?.y, tick: 10_823 },
        leaks: 13,
        meter: { fill: 1, threshold: 25, eruptions: 1 },
      },
      {
        event: { type: 'volcanoErupted', eruption: 2, threshold: 25, x: exit?.x, y: exit?.y, tick: 24_563 },
        leaks: 26,
        meter: { fill: 1, threshold: 31, eruptions: 2 },
      },
      {
        event: { type: 'volcanoErupted', eruption: 3, threshold: 31, x: exit?.x, y: exit?.y, tick: 34_793 },
        leaks: 45,
        meter: { fill: 0, threshold: 39, eruptions: 3 },
      },
    ]);
  }, TEN_MINUTE_GAME_TIMEOUT_MS);
});

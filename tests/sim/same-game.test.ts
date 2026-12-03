import { describe, expect, it } from 'vitest';
import { createWorld, Extractor, selectHud, selectVolcano, setupGame, step, Tower, type World } from '../../src/sim/index.ts';
import { builtGame } from './builtGame.ts';
import { LONG_TEST_TIMEOUT_MS } from '../support/timeouts.ts';

// "Same game as today" from #285 and #286: a change that isn't meant to change play keeps these numbers. They were
// pinned at 2afb0dd before the big map and re-pinned for the lanes to the crater (#448, #449) at b96331a, the approved
// layout, for seed 1 over ten minutes. Retune them only with a change meant to change play (balance, waves, lanes), and
// say so in its PR. The volcano's numbers (#444) are the leaks' fill, 273 untouched and 125 built, against thresholds
// 20, 25, 31, 39, 49, 61, 76.
const SEED = 1;
const TEN_MINUTES = 36_000;

type Outcome = { kills: number; leaks: number; gold: number; volcano: { fill: number; eruptions: number } };

function outcome(world: World): Outcome {
  const { kills, leaks, gold } = selectHud(world);
  const { fill, eruptions } = selectVolcano(world);
  return { kills, leaks, gold, volcano: { fill, eruptions } };
}

describe('the same game from change to change (#286, #448)', () => {
  it('ends ten untouched minutes of seed 1 with 46 kills, 238 leaks and 99 gold', () => {
    const world = createWorld({ seed: SEED });
    setupGame(world);
    while (selectHud(world).tick < TEN_MINUTES) step(world);
    expect(outcome(world)).toEqual({ kills: 46, leaks: 238, gold: 99, volcano: { fill: 48, eruptions: 6 } });
  }, LONG_TEST_TIMEOUT_MS);

  it('ends ten minutes of seed 1 with a mine and two more towers built with 191 kills, 93 leaks and 241 gold', () => {
    const { world, stepTo } = builtGame(SEED);
    stepTo(TEN_MINUTES);

    // Every build went through, so the numbers below cover mining and placing too.
    expect([...world.query(Extractor)]).toHaveLength(1);
    expect([...world.query(Tower)]).toHaveLength(3);
    expect(outcome(world)).toEqual({ kills: 191, leaks: 93, gold: 241, volcano: { fill: 10, eruptions: 4 } });
  }, LONG_TEST_TIMEOUT_MS);
});

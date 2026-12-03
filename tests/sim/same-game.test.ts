import { describe, expect, it } from 'vitest';
import { createWorld, Extractor, selectHud, selectVolcano, setupGame, step, Tower, type World } from '../../src/sim/index.ts';
import { builtGame } from './builtGame.ts';
import { TEN_MINUTE_GAME_TIMEOUT_MS } from './timeouts.ts';

// "Same game as today" from #285 and #286: moving the old 16×13 field into the start core of the 3×3 map changes no
// play. The numbers are what `main` gave at 2afb0dd, before the move, for seed 1 over ten minutes. Retune them only
// with a change meant to change play (balance, waves, lanes), and say so in its PR. The volcano's numbers (#444) are the
// leaks' fill, 275 untouched and 85 built, against thresholds 20, 25, 31, 39, 49, 61, 76.
const SEED = 1;
const TEN_MINUTES = 36_000;

type Outcome = { kills: number; leaks: number; gold: number; volcano: { fill: number; eruptions: number } };

function outcome(world: World): Outcome {
  const { kills, leaks, gold } = selectHud(world);
  const { fill, eruptions } = selectVolcano(world);
  return { kills, leaks, gold, volcano: { fill, eruptions } };
}

describe('the same game as before the big map (#286)', () => {
  it('ends ten untouched minutes of seed 1 with 45 kills, 239 leaks and 95 gold', () => {
    const world = createWorld({ seed: SEED });
    setupGame(world);
    while (selectHud(world).tick < TEN_MINUTES) step(world);
    expect(outcome(world)).toEqual({ kills: 45, leaks: 239, gold: 95, volcano: { fill: 50, eruptions: 6 } });
  }, TEN_MINUTE_GAME_TIMEOUT_MS);

  it('ends ten minutes of seed 1 with a mine and two more towers built with 234 kills, 52 leaks and 281 gold', () => {
    const { world, stepTo } = builtGame(SEED);
    stepTo(TEN_MINUTES);

    // Every build went through, so the numbers below cover mining and placing too.
    expect([...world.query(Extractor)]).toHaveLength(1);
    expect([...world.query(Tower)]).toHaveLength(3);
    expect(outcome(world)).toEqual({ kills: 234, leaks: 52, gold: 281, volcano: { fill: 9, eruptions: 3 } });
  }, TEN_MINUTE_GAME_TIMEOUT_MS);
});

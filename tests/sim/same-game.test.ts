import { describe, expect, it } from 'vitest';
import {
  createWorld,
  Deposit,
  enqueueCommand,
  Extractor,
  Position,
  selectHud,
  setupGame,
  step,
  Tower,
  type World,
} from '../../src/sim/index.ts';
import { field } from './startMap.ts';
import { TEN_MINUTE_GAME_TIMEOUT_MS } from './timeouts.ts';

// "Same game as today" from #285 and #286: moving the old 16×13 field into the start core of the 3×3 map changes no
// play. The numbers are what `main` gave at 2afb0dd, before the move, for seed 1 over ten minutes. Retune them only
// with a change meant to change play (balance, waves, lanes), and say so in its PR.
const SEED = 1;
const TEN_MINUTES = 36_000;

type Outcome = { kills: number; leaks: number; gold: number; lives: number };

function outcome(world: World): Outcome {
  const { kills, leaks, gold, lives } = selectHud(world);
  return { kills, leaks, gold, lives };
}

function newGame(): World {
  const world = createWorld({ seed: SEED });
  setupGame(world);
  return world;
}

/** Steps to tick `tick`, the step after which applies whatever was enqueued. */
function stepTo(world: World, tick: number): void {
  while (selectHud(world).tick < tick) step(world);
}

describe('the same game as before the big map (#286)', () => {
  it('ends ten untouched minutes of seed 1 with 45 kills, 239 leaks and 95 gold', () => {
    const world = newGame();
    stepTo(world, TEN_MINUTES);
    expect(outcome(world)).toEqual({ kills: 45, leaks: 239, gold: 95, lives: -255 });
  }, TEN_MINUTE_GAME_TIMEOUT_MS);

  it('ends ten minutes of seed 1 with a mine and two more towers built with 234 kills, 52 leaks and 281 gold', () => {
    const world = newGame();
    const [deposit] = [...world.query(Deposit, Position)];
    if (deposit === undefined) throw new Error('no deposit');
    const [, , at] = deposit;

    stepTo(world, 2_000);
    enqueueCommand(world, { type: 'placeMine', x: Math.floor(at.x), y: Math.floor(at.y) });
    stepTo(world, 6_000);
    // Inside the U and beside the spawn, on the old field.
    enqueueCommand(world, { type: 'placeTower', ...field(world, { x: 9, y: 6 }) });
    stepTo(world, 12_000);
    enqueueCommand(world, { type: 'placeTower', ...field(world, { x: 1, y: 3 }) });
    stepTo(world, TEN_MINUTES);

    // Every build went through, so the numbers below cover mining and placing too.
    expect([...world.query(Extractor)]).toHaveLength(1);
    expect([...world.query(Tower)]).toHaveLength(3);
    expect(outcome(world)).toEqual({ kills: 234, leaks: 52, gold: 281, lives: -65 });
  }, TEN_MINUTE_GAME_TIMEOUT_MS);
});

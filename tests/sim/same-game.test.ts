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

// "Same game as today" from #285 and #286: a change that isn't meant to change play keeps these numbers. They were
// pinned at 2afb0dd before the big map and re-pinned for the lanes to the crater (#448, #449), at 4d98448, for seed 1 over ten minutes. Retune them only with a change meant to change play (balance, waves,
// lanes), and say so in its PR.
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

describe('the same game from change to change (#286, #448)', () => {
  it('ends ten untouched minutes of seed 1 with 46 kills, 239 leaks and 99 gold', () => {
    const world = newGame();
    stepTo(world, TEN_MINUTES);
    expect(outcome(world)).toEqual({ kills: 46, leaks: 239, gold: 99, lives: -254 });
  }, TEN_MINUTE_GAME_TIMEOUT_MS);

  it('ends ten minutes of seed 1 with a mine and two more towers built with 136 kills, 149 leaks and 192 gold', () => {
    const world = newGame();
    const [deposit] = [...world.query(Deposit, Position)];
    if (deposit === undefined) throw new Error('no deposit');
    const [, , at] = deposit;

    stepTo(world, 2_000);
    enqueueCommand(world, { type: 'placeMine', x: Math.floor(at.x), y: Math.floor(at.y) });
    stepTo(world, 6_000);
    // Beside the west lane's last leg and beside its entrance to the start region.
    enqueueCommand(world, { type: 'placeTower', ...field(world, { x: 7, y: 11 }) });
    stepTo(world, 12_000);
    enqueueCommand(world, { type: 'placeTower', ...field(world, { x: 1, y: 14 }) });
    stepTo(world, TEN_MINUTES);

    // Every build went through, so the numbers below cover mining and placing too.
    expect([...world.query(Extractor)]).toHaveLength(1);
    expect([...world.query(Tower)]).toHaveLength(3);
    expect(outcome(world)).toEqual({ kills: 136, leaks: 149, gold: 192, lives: -159 });
  }, TEN_MINUTE_GAME_TIMEOUT_MS);
});

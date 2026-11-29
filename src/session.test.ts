import { describe, expect, it } from 'vitest';
import { createGameSession } from './session.ts';
import { DT, createWorld, selectClock, serialize, setupGame } from './sim/index.ts';

const ticks = (n: number): number => n * DT + DT / 1000;

function freshGame(seed: number): string {
  const world = createWorld({ seed });
  setupGame(world);
  return serialize(world);
}

describe('createGameSession', () => {
  it('restart starts a fresh world at tick 0 with the starting content and a newly chosen seed', () => {
    const seeds = [7, 8];
    const session = createGameSession({ chooseSeed: () => seeds.shift() ?? 0 });
    session.frame(ticks(5));
    const first = session.world;

    session.restart();

    expect(session.world).not.toBe(first);
    expect(session.seed).toBe(8);
    expect(selectClock(session.world).tick).toBe(0);
    expect(serialize(session.world)).toBe(freshGame(8));
  });

  it('drives only the new world after restart', () => {
    const session = createGameSession({ chooseSeed: () => 1 });
    session.frame(ticks(3));
    const old = session.world;

    session.restart();
    session.frame(ticks(4));

    expect(selectClock(old).tick).toBe(3);
    expect(selectClock(session.world).tick).toBe(4);
  });

  it('replays the same game when the seed is fixed', () => {
    const session = createGameSession({ chooseSeed: () => 42 });
    for (let i = 0; i < 20; i++) session.frame(ticks(5));
    const before = serialize(session.world);

    session.restart();
    for (let i = 0; i < 20; i++) session.frame(ticks(5));

    expect(serialize(session.world)).toBe(before);
  });
});

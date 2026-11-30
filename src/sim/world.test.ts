import { describe, expect, it } from 'vitest';
import { enqueueCommand } from './commands.ts';
import { Position, PreviousPosition } from './components.ts';
import { createWorld, serialize, step } from './world.ts';
import { selectClock, selectEvents } from './selectors.ts';
import { setupGame } from './setup.ts';
import { Rng } from './singletons.ts';
import { nextFloat } from './utils/random.ts';

function stepN(world: ReturnType<typeof createWorld>, ticks: number): void {
  for (let i = 0; i < ticks; i++) step(world);
}

describe('step', () => {
  it('advances the tick by one per step', () => {
    const world = createWorld({ seed: 1 });
    stepN(world, 3);
    expect(selectClock(world).tick).toBe(3);
  });

  it('applies a command at the start of the next step, not when enqueued', () => {
    const world = createWorld({ seed: 1 });
    enqueueCommand(world, { type: 'setSpeed', speed: 4 });
    expect(selectClock(world).speed).toBe(1);

    step(world);

    expect(selectClock(world)).toEqual({ tick: 1, paused: false, speed: 4 });
    expect(selectEvents(world)).toEqual([{ type: 'speedChanged', speed: 4, tick: 0 }]);
  });

  it('ignores speeds outside GAME_SPEEDS', () => {
    const world = createWorld({ seed: 1 });
    enqueueCommand(world, { type: 'setSpeed', speed: 3 });
    enqueueCommand(world, { type: 'setSpeed', speed: Number.NaN });
    step(world);
    expect(selectClock(world).speed).toBe(1);
    expect(selectEvents(world)).toEqual([]);
  });

  it('while paused, applies commands but freezes the tick and gameplay', () => {
    const world = createWorld({ seed: 1 });
    setupGame(world);
    step(world);
    enqueueCommand(world, { type: 'togglePause' });
    // The pausing step still runs its tick; the pause takes effect from the next step.
    step(world);
    const frozen = serialize(world);
    expect(selectClock(world)).toMatchObject({ tick: 2, paused: true });

    stepN(world, 10);
    // Only the cleared event list differs from the pausing step.
    expect(selectEvents(world)).toEqual([]);
    expect(JSON.parse(serialize(world)).components).toEqual(JSON.parse(frozen).components);
    expect(selectClock(world).tick).toBe(2);

    // The resuming step only applies the command; ticks carry on from the next step.
    enqueueCommand(world, { type: 'togglePause' });
    step(world);
    expect(selectClock(world)).toMatchObject({ tick: 2, paused: false });
    expect(selectEvents(world)).toEqual([{ type: 'pauseChanged', paused: false, tick: 2 }]);
    step(world);
    expect(selectClock(world).tick).toBe(3);
  });

  it('clears events at the start of the next step', () => {
    const world = createWorld({ seed: 1 });
    enqueueCommand(world, { type: 'togglePause' });
    step(world);
    expect(selectEvents(world)).toHaveLength(1);
    step(world);
    expect(selectEvents(world)).toEqual([]);
  });

  it('keeps last tick position in PreviousPosition for interpolation', () => {
    const world = createWorld({ seed: 1 });
    setupGame(world);
    step(world);
    const [before] = [...world.query(Position, PreviousPosition)].map(([, p]) => ({ ...p }));
    step(world);
    const [[, position, previous] = []] = [...world.query(Position, PreviousPosition)];
    expect(previous).toEqual(before);
    expect(position).not.toEqual(before);
  });
});

describe('determinism', () => {
  function run(seed: number): string {
    const world = createWorld({ seed });
    setupGame(world);
    // Long enough for enemies to spawn, walk the whole path and leak.
    for (let tick = 0; tick < 2000; tick++) {
      if (tick === 100) enqueueCommand(world, { type: 'setSpeed', speed: 2 });
      if (tick === 300 || tick === 350) enqueueCommand(world, { type: 'togglePause' });
      // Draw from the RNG so its state is part of what must match.
      nextFloat(world.singleton(Rng));
      step(world);
    }
    return serialize(world);
  }

  it('gives identical worlds for the same seed and commands after 2,000 ticks', () => {
    expect(run(42)).toEqual(run(42));
  });

  it('gives different RNG sequences for different seeds', () => {
    const draws = (seed: number): number[] => {
      const rng = createWorld({ seed }).singleton(Rng);
      return Array.from({ length: 10 }, () => nextFloat(rng));
    };
    expect(draws(1)).toEqual(draws(1));
    expect(draws(1)).not.toEqual(draws(2));
  });
});

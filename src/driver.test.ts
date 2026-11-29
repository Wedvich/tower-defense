import { describe, expect, it } from 'vitest';
import { MAX_STEPS_PER_FRAME, createFixedStepDriver } from './driver.ts';
import { DT, createWorld, enqueueCommand, selectClock } from './sim/index.ts';

// Slightly over a whole number of ticks, so float rounding cannot drop a step.
const ticks = (n: number): number => n * DT + DT / 1000;

describe('createFixedStepDriver', () => {
  it('runs one step per tick of real time and reports the remainder as alpha', () => {
    const world = createWorld({ seed: 1 });
    const driver = createFixedStepDriver(world);

    expect(driver.frame(DT / 2).alpha).toBeCloseTo(0.5);
    expect(selectClock(world).tick).toBe(0);

    driver.frame(ticks(3));
    expect(selectClock(world).tick).toBe(3);
  });

  it('scales real time by game speed', () => {
    const world = createWorld({ seed: 1 });
    const driver = createFixedStepDriver(world);
    enqueueCommand(world, { type: 'setSpeed', speed: 2 });

    driver.frame(ticks(1)); // applies setSpeed during its only step
    driver.frame(ticks(2));

    expect(selectClock(world).tick).toBe(1 + 4);
  });

  it(`runs at most ${MAX_STEPS_PER_FRAME} steps per frame and drops the backlog`, () => {
    const world = createWorld({ seed: 1 });
    const driver = createFixedStepDriver(world);

    driver.frame(10);
    expect(selectClock(world).tick).toBe(MAX_STEPS_PER_FRAME);

    driver.frame(0);
    expect(selectClock(world).tick).toBe(MAX_STEPS_PER_FRAME);
  });

  it('stops advancing while paused but still applies commands', () => {
    const world = createWorld({ seed: 1 });
    const driver = createFixedStepDriver(world);
    enqueueCommand(world, { type: 'togglePause' });

    const pausing = driver.frame(ticks(3));
    expect(selectClock(world)).toMatchObject({ tick: 0, paused: true });
    expect(pausing.events).toEqual([{ type: 'pauseChanged', paused: true, tick: 0 }]);

    driver.frame(ticks(3));
    expect(selectClock(world).tick).toBe(0);

    enqueueCommand(world, { type: 'togglePause' });
    driver.frame(0);
    driver.frame(ticks(2));
    // The unpausing step runs one tick, then two more from real time.
    expect(selectClock(world)).toMatchObject({ tick: 3, paused: false });
  });
});

import { describe, expect, it } from 'vitest';
import { Position } from './components.ts';
import { TICK_RATE } from './config.ts';
import { DemoOrbit, spawnDemo } from './demo.ts';
import { createWorld, step } from './world.ts';

describe('DemoMovement', () => {
  it('moves the demo entity around its orbit and back to the start', () => {
    const world = createWorld({ seed: 1 });
    const entity = spawnDemo(world);
    const orbit = world.get(entity, DemoOrbit);
    const start = { ...world.get(entity, Position) };
    if (orbit === undefined) throw new Error('demo has no orbit');

    step(world);
    expect(world.get(entity, Position)).not.toEqual(start);

    const ticksPerLap = Math.round(((2 * Math.PI) / orbit.angularSpeed) * TICK_RATE);
    for (let i = 1; i < ticksPerLap; i++) step(world);
    const end = world.get(entity, Position);
    expect(end?.x).toBeCloseTo(start.x ?? Number.NaN, 1);
    expect(end?.y).toBeCloseTo(start.y ?? Number.NaN, 1);
  });
});

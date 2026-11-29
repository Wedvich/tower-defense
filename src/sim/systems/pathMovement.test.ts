import { describe, expect, it } from 'vitest';
import { Facing, Position, PreviousPosition } from '../components.ts';
import { TICK_RATE } from '../config.ts';
import { createWorld, step } from '../world.ts';
import { addEnemy, stepN } from './testing.ts';

describe('PathMovement', () => {
  it('moves at tiles per second along the first leg', () => {
    const world = createWorld({ seed: 1 });
    const enemy = addEnemy(world, 0, 1.5);
    stepN(world, 2 * TICK_RATE);
    expect(world.get(enemy, Position)?.x).toBeCloseTo(3, 9);
    expect(world.get(enemy, Position)?.y).toBe(2.5);
    expect(world.get(enemy, Facing)).toEqual({ angle: 0 });
  });

  it('turns the corner exactly and faces along the new segment', () => {
    const world = createWorld({ seed: 1 });
    // 1 tile/s from 12 tiles in: the corner at 12.5 is half a second away.
    const enemy = addEnemy(world, 12, 1);
    stepN(world, TICK_RATE);
    const position = world.get(enemy, Position);
    expect(position?.x).toBe(12.5);
    expect(position?.y).toBeCloseTo(3, 9);
    expect(world.get(enemy, Facing)?.angle).toBe(Math.PI / 2);

    stepN(world, 7 * TICK_RATE);
    expect(world.get(enemy, Position)?.y).toBe(9.5);
    expect(world.get(enemy, Position)?.x).toBeCloseTo(12, 9);
    expect(world.get(enemy, Facing)?.angle).toBe(Math.PI);
  });

  it('never cuts the corner: every tick near it stays on the path', () => {
    const world = createWorld({ seed: 1 });
    const enemy = addEnemy(world, 11, 3);
    for (let i = 0; i < TICK_RATE; i++) {
      step(world);
      const position = world.get(enemy, Position);
      if (position === undefined) throw new Error('enemy vanished');
      const onFirstLeg = position.y === 2.5 && position.x <= 12.5;
      const onSecondLeg = position.x === 12.5 && position.y >= 2.5;
      expect(onFirstLeg || onSecondLeg).toBe(true);
    }
  });

  it('keeps last tick position for interpolation', () => {
    const world = createWorld({ seed: 1 });
    const enemy = addEnemy(world, 0, 6);
    step(world);
    const before = { ...world.get(enemy, Position) };
    step(world);
    expect(world.get(enemy, PreviousPosition)).toEqual(before);
    expect(world.get(enemy, Position)?.x).toBeCloseTo(0.2, 9);
  });
});

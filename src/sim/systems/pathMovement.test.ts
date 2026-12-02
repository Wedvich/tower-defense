import { describe, expect, it } from 'vitest';
import { Facing, Position, PreviousFacing, PreviousPosition } from '../components.ts';
import { DT, PATH_CORNER_RADIUS, TICK_RATE } from '../config.ts';
import { GameMap, GameState } from '../singletons.ts';
import { angleDelta } from '../utils/angle.ts';
import { buildPath } from '../utils/path.ts';
import { createWorld, step } from '../world.ts';
import { addEnemy, FIELD, stepN } from './testing.ts';

const R = PATH_CORNER_RADIUS;
/** The start lane's legs, in world tiles: the old field's row 2.5, column 12.5 and row 10.5, offset by `FIELD`. */
const TOP = FIELD.y + 2.5;
const EAST = FIELD.x + 12.5;
const BOTTOM = FIELD.y + 10.5;
/** The first corner's arc, from (EAST - R, TOP) heading east to (EAST, TOP + R) heading south. */
const FIRST_ARC = { centre: { x: EAST - R, y: TOP + R }, length: (Math.PI / 2) * R } as const;

describe('PathMovement', () => {
  it('moves at tiles per second along the first leg', () => {
    const world = createWorld({ seed: 1 });
    const enemy = addEnemy(world, 0, 1.5);
    stepN(world, 2 * TICK_RATE);
    expect(world.get(enemy, Position)?.x).toBeCloseTo(FIELD.x + 3, 9);
    expect(world.get(enemy, Position)?.y).toBe(TOP);
    expect(world.get(enemy, Facing)).toEqual({ angle: 0 });
  });

  it('rounds the corner and faces along the next leg after it', () => {
    const world = createWorld({ seed: 1 });
    // 1 tile/s from 12 in: one second later, 1 tile walked, of which the arc took its length.
    const enemy = addEnemy(world, 12, 1);
    stepN(world, TICK_RATE);
    const position = world.get(enemy, Position);
    expect(position?.x).toBe(EAST);
    expect(position?.y).toBeCloseTo(TOP + R + (1 - (R + FIRST_ARC.length)), 9);
    expect(world.get(enemy, Facing)?.angle).toBe(Math.PI / 2);

    stepN(world, 8 * TICK_RATE);
    expect(world.get(enemy, Position)?.y).toBe(BOTTOM);
    expect(world.get(enemy, Facing)?.angle).toBe(Math.PI);
  });

  it('walks the corner arc at constant speed, turning a little each tick along its tangent', () => {
    const world = createWorld({ seed: 1 });
    const speed = 1.5;
    const enemy = addEnemy(world, 11.5, speed);
    world.add(enemy, PreviousFacing, { angle: 0 });
    step(world);

    let arcTicks = 0;
    for (let i = 0; i < TICK_RATE; i++) {
      const before = { ...world.get(enemy, Position) };
      const facingBefore = world.get(enemy, Facing)?.angle ?? Number.NaN;
      step(world);
      const position = world.get(enemy, Position);
      const facing = world.get(enemy, Facing)?.angle;
      if (position === undefined || facing === undefined) throw new Error('enemy vanished');

      // Same distance per tick on the arc as on the straights; the straight-line chord of a 0.025-tile arc step is ~1e-5 shorter.
      expect(Math.hypot(position.x - (before.x ?? 0), position.y - (before.y ?? 0))).toBeCloseTo(speed * DT, 4);
      expect(world.get(enemy, PreviousFacing)?.angle).toBe(facingBefore);
      const turn = angleDelta(facingBefore, facing);
      expect(turn).toBeGreaterThanOrEqual(0);
      expect(turn).toBeLessThanOrEqual((speed * DT) / R + 1e-12);

      const onFirstLeg = position.y === TOP && position.x <= EAST - R;
      const onSecondLeg = position.x === EAST && position.y >= TOP + R;
      if (onFirstLeg || onSecondLeg) continue;
      arcTicks++;
      const { centre } = FIRST_ARC;
      expect(Math.hypot(position.x - centre.x, position.y - centre.y)).toBeCloseTo(R, 12);
      // Tangent heading: a quarter turn clockwise from the centre-to-walker direction.
      const outward = Math.atan2(position.y - centre.y, position.x - centre.x);
      expect(angleDelta(outward + Math.PI / 2, facing)).toBeCloseTo(0, 12);
    }
    // A quarter arc of 0.25 at 1.5 tiles/s is ~15.7 ticks: 15 or 16 samples land on it, depending on phase.
    const ticksOnArc = FIRST_ARC.length / (speed * DT);
    expect(arcTicks).toBeGreaterThanOrEqual(Math.floor(ticksOnArc));
    expect(arcTicks).toBeLessThanOrEqual(Math.ceil(ticksOnArc));
    expect(world.get(enemy, Facing)?.angle).toBe(Math.PI / 2);
  });

  it('keeps last tick position for interpolation', () => {
    const world = createWorld({ seed: 1 });
    const enemy = addEnemy(world, 0, 6);
    step(world);
    const before = { ...world.get(enemy, Position) };
    step(world);
    expect(world.get(enemy, PreviousPosition)).toEqual(before);
    expect(world.get(enemy, Position)?.x).toBeCloseTo(FIELD.x + 0.2, 9);
  });

  it("walks and leaks on the world's own lane, not the default U", () => {
    const world = createWorld({ seed: 1 });
    // A 3-4-5 diagonal: no corners, length 5, nothing like the U.
    Object.assign(world.singleton(GameMap), { lanes: [{ region: 0, geometry: buildPath([{ x: 1, y: 1 }, { x: 4, y: 5 }]) }] });
    const enemy = addEnemy(world, 0, 2.5 * TICK_RATE, 1, 0);
    step(world);
    expect(world.get(enemy, Position)?.x).toBeCloseTo(2.5, 12);
    expect(world.get(enemy, Position)?.y).toBeCloseTo(3, 12);
    expect(world.get(enemy, Facing)?.angle).toBe(Math.atan2(4, 3));
    expect(world.singleton(GameState).leaks).toBe(0);
    // At 5 tiles it reaches this lane's end, far short of the U's, and leaks.
    step(world);
    expect(world.singleton(GameState).leaks).toBe(1);
    expect(world.has(enemy, Position)).toBe(false);
  });
});

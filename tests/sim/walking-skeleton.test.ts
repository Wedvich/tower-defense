import { describe, expect, it } from 'vitest';
import {
  createWorld,
  enqueueCommand,
  MAP_HEIGHT,
  MAP_WIDTH,
  Position,
  Renderable,
  selectEvents,
  selectHud,
  serialize,
  setupGame,
  step,
  TICK_RATE,
  type World,
} from '../../src/sim/index.ts';

const SEED = 1;

function newGame(seed = SEED): World {
  const world = createWorld({ seed });
  setupGame(world);
  return world;
}

function stepN(world: World, ticks: number): void {
  for (let i = 0; i < ticks; i++) step(world);
}

function demoPosition(world: World): { x: number; y: number } {
  const rows = [...world.query(Position, Renderable)];
  expect(rows).toHaveLength(1);
  const [[, position] = []] = rows;
  if (position === undefined) throw new Error('no renderable entity');
  return { x: position.x, y: position.y };
}

describe('walking skeleton', () => {
  it('starts a new game with one demo.cube on the map at tick 0, running at ×1', () => {
    const world = newGame();
    expect(selectHud(world)).toEqual({ tick: 0, paused: false, speed: 1 });
    const [[, , renderable] = []] = [...world.query(Position, Renderable)];
    expect(renderable).toEqual({ assetId: 'demo.cube' });
  });

  it('keeps the demo cube looping inside the map over a 10,000-tick run', () => {
    const world = newGame();
    const start = demoPosition(world);
    let left = Infinity;
    let right = -Infinity;
    for (let i = 0; i < 10_000; i++) {
      step(world);
      const { x, y } = demoPosition(world);
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThanOrEqual(MAP_WIDTH);
      expect(y).toBeGreaterThanOrEqual(0);
      expect(y).toBeLessThanOrEqual(MAP_HEIGHT);
      left = Math.min(left, x);
      right = Math.max(right, x);
    }
    expect(selectHud(world).tick).toBe(10_000);
    // It actually moves in a loop rather than drifting or sitting still.
    expect(right - left).toBeGreaterThan(1);
    const loopTicks = Math.round(2 * Math.PI * TICK_RATE);
    const fresh = newGame();
    stepN(fresh, loopTicks);
    const back = demoPosition(fresh);
    expect(back.x).toBeCloseTo(start.x, 1);
    expect(back.y).toBeCloseTo(start.y, 1);
  });

  it('freezes the tick and the cube while paused and continues from the same state on resume', () => {
    const world = newGame();
    stepN(world, 120);
    enqueueCommand(world, { type: 'togglePause' });
    step(world);
    expect(selectHud(world)).toMatchObject({ tick: 120, paused: true });
    const frozen = demoPosition(world);

    stepN(world, 5_000);
    expect(selectHud(world).tick).toBe(120);
    expect(demoPosition(world)).toEqual(frozen);

    enqueueCommand(world, { type: 'togglePause' });
    step(world);
    expect(selectHud(world)).toMatchObject({ tick: 121, paused: false });

    // Pausing for 5,000 steps leaves no trace: same state as a game that never paused.
    const unpaused = newGame();
    stepN(unpaused, 121);
    expect(demoPosition(world)).toEqual(demoPosition(unpaused));
  });

  it('changes speed only through setSpeed commands, without changing what one tick does', () => {
    const world = newGame();
    for (const speed of [4, 2, 1, 4]) {
      enqueueCommand(world, { type: 'setSpeed', speed });
      step(world);
      expect(selectHud(world).speed).toBe(speed);
      expect(selectEvents(world)).toEqual([{ type: 'speedChanged', speed, tick: selectHud(world).tick - 1 }]);
    }
    // Speed is how many ticks the driver runs per frame; the sim advances one tick per step at any speed.
    const reference = newGame();
    stepN(reference, 4);
    expect(demoPosition(world)).toEqual(demoPosition(reference));
  });

  it('serializes to JSON that round-trips exactly after a long run with pauses and speed changes', () => {
    const world = newGame();
    for (let tick = 0; tick < 3_000; tick++) {
      if (tick % 500 === 0) enqueueCommand(world, { type: 'togglePause' });
      if (tick % 700 === 0) enqueueCommand(world, { type: 'setSpeed', speed: (tick / 700) % 2 === 0 ? 2 : 4 });
      step(world);
    }
    const snapshot = serialize(world);
    expect(JSON.stringify(JSON.parse(snapshot))).toBe(snapshot);
    expect(serialize(world)).toBe(snapshot);
  });
});

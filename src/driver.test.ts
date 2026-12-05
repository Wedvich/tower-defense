import { describe, expect, it } from 'vitest';
import { MAX_STEPS_PER_FRAME, createFixedStepDriver } from './driver.ts';
import {
  DT,
  Facing,
  Position,
  PreviousFacing,
  Projectile,
  PreviousPosition,
  createWorld,
  enqueueCommand,
  lerpAngle,
  selectClock,
  selectEvents,
  serialize,
  setupGame,
  step,
  type Entity,
  type GameEvent,
  type GameSpeed,
  type World,
} from './sim/index.ts';
import { LONG_TEST_TIMEOUT_MS } from '../tests/support/timeouts.ts';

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

    // The pausing step still runs its tick, then no more steps run.
    const pausing = driver.frame(ticks(3));
    expect(selectClock(world)).toMatchObject({ tick: 1, paused: true });
    expect(pausing.events).toEqual([{ type: 'pauseChanged', paused: true, tick: 0 }]);

    driver.frame(ticks(3));
    expect(selectClock(world).tick).toBe(1);

    // The unpausing step runs no tick, then two run from real time.
    enqueueCommand(world, { type: 'togglePause' });
    driver.frame(0);
    expect(selectClock(world)).toMatchObject({ tick: 1, paused: false });
    driver.frame(ticks(2));
    expect(selectClock(world).tick).toBe(3);
  });

  it('hands the next frame the events of steps run between frames, in tick order, then its own', () => {
    const reference = createWorld({ seed: 1 });
    setupGame(reference);
    const expected: GameEvent[] = [];
    let steppedCount = 0;
    // Seed 1's ticks 959 and 960 carry a hit and a kill, so the frame's own steps have events to order after the stepped.
    for (let i = 0; i < 960; i++) {
      if (i === 958) steppedCount = expected.length;
      step(reference);
      expected.push(...selectEvents(reference));
    }
    expect(new Set(expected.map((event) => event.type)).size).toBeGreaterThan(1);
    expect(steppedCount).toBeGreaterThan(0);
    expect(expected.length).toBeGreaterThan(steppedCount);

    const world = createWorld({ seed: 1 });
    setupGame(world);
    const driver = createFixedStepDriver(world);
    for (let i = 0; i < 958; i++) driver.step();
    const { events } = driver.frame(ticks(2));

    expect(events).toEqual(expected);
    expect(serialize(world)).toBe(serialize(reference));
    expect(driver.frame(0).events).toEqual([]);
  });

  it('hands a paused frame the events of steps run while paused', () => {
    const world = createWorld({ seed: 1 });
    const driver = createFixedStepDriver(world);
    enqueueCommand(world, { type: 'togglePause' });
    driver.step();
    enqueueCommand(world, { type: 'setSpeed', speed: 2 });
    driver.step();

    const paused = driver.frame(ticks(3));

    expect(selectClock(world)).toMatchObject({ tick: 1, paused: true });
    expect(paused.events).toEqual([
      { type: 'pauseChanged', paused: true, tick: 0 },
      { type: 'speedChanged', speed: 2, tick: 1 },
    ]);
  });
});

describe('createFixedStepDriver across pause, resume and speed changes', () => {
  // Interpolated like src/render/sync.ts: what the renderer draws for this world and alpha.
  type Pose = { readonly x: number; readonly y: number; readonly angle: number };
  function drawn(world: World, alpha: number): ReadonlyMap<Entity, Pose> {
    const poses = new Map<Entity, Pose>();
    for (const [entity, position] of world.query(Position)) {
      const previous = world.get(entity, PreviousPosition) ?? position;
      const facing = world.get(entity, Facing);
      const previousFacing = world.get(entity, PreviousFacing) ?? facing;
      poses.set(entity, {
        x: previous.x + (position.x - previous.x) * alpha,
        y: previous.y + (position.y - previous.y) * alpha,
        angle: facing === undefined || previousFacing === undefined ? 0 : lerpAngle(previousFacing.angle, facing.angle, alpha),
      });
    }
    return poses;
  }

  function expectSamePoses(actual: ReadonlyMap<Entity, Pose>, expected: ReadonlyMap<Entity, Pose>): void {
    expect([...actual.keys()]).toEqual([...expected.keys()]);
    for (const [entity, pose] of expected) {
      const other = actual.get(entity);
      expect(other).toBeDefined();
      if (other === undefined) continue;
      expect(Math.abs(other.x - pose.x)).toBeLessThan(1e-9);
      expect(Math.abs(other.y - pose.y)).toBeLessThan(1e-9);
      expect(Math.abs(other.angle - pose.angle)).toBeLessThan(1e-9);
    }
  }

  it('freezes exactly where it was drawn on pause and carries on exactly on resume, with jittered frames', () => {
    const world = createWorld({ seed: 1 });
    setupGame(world);
    const driver = createFixedStepDriver(world);
    // Never paused: the sim state at each tick is what the paused game must show at that tick.
    const reference = createWorld({ seed: 1 });
    setupGame(reference);

    let rngState = 7;
    const jitteredSeconds = (): number => {
      rngState = (rngState * 1103515245 + 12345) % 2 ** 31;
      return 0.008 + (rngState / 2 ** 31) * 0.03;
    };

    let gameTime = 0;
    const frame = (realSeconds = jitteredSeconds()): { alpha: number; gameTime: number } => {
      const { alpha } = driver.frame(realSeconds);
      const now = selectClock(world).tick + alpha;
      expect(alpha).toBeGreaterThanOrEqual(0);
      expect(alpha).toBeLessThan(1);
      expect(now).toBeGreaterThanOrEqual(gameTime - 1e-9);
      gameTime = now;
      return { alpha, gameTime: now };
    };
    const setSpeed = (speed: GameSpeed): void => {
      enqueueCommand(world, { type: 'setSpeed', speed });
      while (selectClock(world).speed !== speed) frame();
    };

    // Long enough for bolts to be in flight and towers to turn; covers ×1 and ×2, with ×4 stretches between.
    let heldBolts = 0;
    for (let cycle = 0; cycle < 40; cycle++) {
      setSpeed(4);
      for (let i = 0; i < 20; i++) frame();
      const speed: GameSpeed = cycle % 2 === 0 ? 1 : 2;
      setSpeed(speed);
      for (let i = 0; i < 5; i++) frame();

      enqueueCommand(world, { type: 'togglePause' });
      while (!selectClock(world).paused) frame();
      // From here the game is paused: every frame draws exactly what the first paused frame drew.
      const held = frame();
      const heldPoses = drawn(world, held.alpha);
      heldBolts += [...world.query(Projectile)].length;
      for (let i = 0; i < 5; i++) {
        const paused = frame();
        expect(paused.gameTime).toBe(held.gameTime);
        expectSamePoses(drawn(world, paused.alpha), heldPoses);
      }

      enqueueCommand(world, { type: 'togglePause' });
      const realSeconds = jitteredSeconds();
      const resumed = frame(realSeconds);
      expect(selectClock(world).paused).toBe(false);
      // Game time carries on from the held pose by exactly this frame's real time, scaled by speed.
      expect(Math.abs(resumed.gameTime - (held.gameTime + (realSeconds * speed) / DT))).toBeLessThan(1e-9);
      while (selectClock(reference).tick < selectClock(world).tick) step(reference);
      expectSamePoses(drawn(world, resumed.alpha), drawn(reference, resumed.alpha));
    }

    // Bolts (the fastest movers) were in flight during the pauses, so the poses above cover them.
    expect(heldBolts).toBeGreaterThan(0);
  }, LONG_TEST_TIMEOUT_MS);
});

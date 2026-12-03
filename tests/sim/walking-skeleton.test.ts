import { describe, expect, it } from 'vitest';
import { RESOURCE_TYPES, WAVE_FIRST_SIZE } from '../../src/sim/config.ts';
import {
  createWorld,
  enqueueCommand,
  Position,
  Renderable,
  selectEvents,
  selectHud,
  selectMap,
  selectVolcano,
  serialize,
  setupGame,
  step,
  type World,
} from '../../src/sim/index.ts';
import { field, mapDeposits, startLane } from './startMap.ts';
import { LONG_TEST_TIMEOUT_MS } from '../support/timeouts.ts';

const SEED = 1;

function newGame(seed = SEED): World {
  const world = createWorld({ seed });
  setupGame(world);
  return world;
}

function stepN(world: World, ticks: number): void {
  for (let i = 0; i < ticks; i++) step(world);
}

/** Positions of every renderable entity, in entity order. */
function positions(world: World): { x: number; y: number }[] {
  return [...world.query(Position, Renderable)].map(([, { x, y }]) => ({ x, y }));
}

/** The map's deposits as `renderables` lists them: one per deposit on the map, at its tile centre. */
function depositRenderables(world: World): { assetId: string; x: number; y: number }[] {
  return mapDeposits(world).map(({ resource, tile }) => ({
    assetId: RESOURCE_TYPES[resource].depositAssetId,
    x: tile.x + 0.5,
    y: tile.y + 0.5,
  }));
}

function renderables(world: World): { assetId: string; x: number; y: number }[] {
  return [...world.query(Position, Renderable)].map(([, { x, y }, { assetId }]) => ({ assetId, x, y }));
}

describe('walking skeleton', () => {
  it('starts a new game with only the tower and the deposits at tick 0, running at ×1, then spawns an enemy.grunt', () => {
    const world = newGame();
    // Before wave 1's first spawn the HUD reads wave 0, spawning, with nothing to call (#274). toMatchObject only while
    // the sim's HUD still carries the field the volcano replaced (#445 removes it, and can make this toEqual again).
    expect(selectHud(world)).toMatchObject({
      tick: 0,
      paused: false,
      speed: 1,
      kills: 0,
      leaks: 0,
      gold: 50,
      towerCost: 50,
      towersLeft: 1,
      wave: 0,
      wavePhase: 'spawning',
      breakSecondsLeft: 0,
      canCallWave: false,
      volcano: { crater: field(world, { x: 10.5, y: 10.5 }), fill: 0, threshold: 20, eruptions: 0 },
    });
    expect(selectVolcano(world)).toEqual({ crater: field(world, { x: 10.5, y: 10.5 }), fill: 0, threshold: 20, eruptions: 0 });
    const tower = { assetId: 'tower.basic', ...field(world, { x: 3.5, y: 12.5 }) };
    expect(renderables(world)).toEqual([tower, ...depositRenderables(world)]);
    step(world);
    expect(renderables(world)).toEqual([
      tower,
      ...depositRenderables(world),
      { assetId: 'enemy.grunt', ...startLane(world).waypoints[0] },
    ]);
  });

  it('keeps every enemy inside the map over a 10,000-tick run', () => {
    const world = newGame();
    const { width, height } = selectMap(world);
    // Plain comparisons, one `expect` at the end: four `expect` calls per entity per tick cost more than stepping (#129).
    const outside: string[] = [];
    for (let i = 0; i < 10_000; i++) {
      step(world);
      for (const { x, y } of positions(world)) {
        // Negated in-bounds check, so NaN counts as outside.
        if (!(x >= 0 && x <= width && y >= 0 && y <= height)) outside.push(`tick ${selectHud(world).tick}: (${x}, ${y})`);
      }
    }
    expect(outside).toEqual([]);
    expect(selectHud(world).tick).toBe(10_000);
    expect(selectHud(world).leaks).toBeGreaterThan(0);
  }, LONG_TEST_TIMEOUT_MS);

  it('freezes the tick and the enemies while paused and continues from the same state on resume', () => {
    const world = newGame();
    stepN(world, 120);
    enqueueCommand(world, { type: 'togglePause' });
    step(world);
    expect(selectHud(world)).toMatchObject({ tick: 121, paused: true });
    const frozen = positions(world);

    stepN(world, 5_000);
    expect(selectHud(world).tick).toBe(121);
    expect(positions(world)).toEqual(frozen);

    enqueueCommand(world, { type: 'togglePause' });
    step(world);
    expect(selectHud(world)).toMatchObject({ tick: 121, paused: false });

    // Pausing for 5,000 steps leaves no trace: same state as a game that never paused.
    const unpaused = newGame();
    stepN(unpaused, 121);
    expect(positions(world)).toEqual(positions(unpaused));
  });

  it('changes speed only through setSpeed commands, without changing what one tick does', () => {
    const world = newGame();
    for (const speed of [4, 2, 1, 4]) {
      enqueueCommand(world, { type: 'setSpeed', speed });
      step(world);
      expect(selectHud(world).speed).toBe(speed);
      const { tick } = selectHud(world);
      // Tick 1 also starts wave 1 (#274); no other event comes from a speed change.
      const waveStarted = tick === 1 ? [{ type: 'waveStarted', wave: 1, size: WAVE_FIRST_SIZE, tick }] : [];
      expect(selectEvents(world)).toEqual([{ type: 'speedChanged', speed, tick: tick - 1 }, ...waveStarted]);
    }
    // Speed is how many ticks the driver runs per frame; the sim advances one tick per step at any speed.
    const reference = newGame();
    stepN(reference, 4);
    expect(positions(world)).toEqual(positions(reference));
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

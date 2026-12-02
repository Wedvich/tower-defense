import { describe, expect, it } from 'vitest';
import { enqueueCommand, type Command } from '../commands.ts';
import { Deposit, Extractor, Position } from '../components.ts';
import { MINE_COST, MINE_INTERVAL_TICKS, MINE_YIELD, STARTING_GOLD, type Point } from '../config.ts';
import type { World } from '../ecs/world.ts';
import type { GameEvent } from '../events.ts';
import { selectClock, selectEvents, selectHud } from '../selectors.ts';
import { setupGame } from '../setup.ts';
import { Spawner } from '../singletons.ts';
import { createWorld, serialize, step } from '../world.ts';
import { START_DEPOSITS } from './testing.ts';

const DEPOSIT_TILE: Point = START_DEPOSITS[0]?.tile ?? { x: -1, y: -1 };

/** The real game with no enemies, so the mine is the only source of gold. */
function quietGame(): World {
  const world = createWorld({ seed: 1 });
  setupGame(world);
  world.singleton(Spawner).nextSpawnTick = null;
  return world;
}

function produced(world: World): Extract<GameEvent, { type: 'resourceProduced' }>[] {
  return selectEvents(world).filter((event) => event.type === 'resourceProduced');
}

/** Steps `steps` times and returns the tick of every payout, one entry per event. */
function payoutTicks(world: World, steps: number): number[] {
  const ticks: number[] = [];
  for (let i = 0; i < steps; i++) {
    step(world);
    for (const event of produced(world)) ticks.push(event.tick);
  }
  return ticks;
}

/** Sends `command` and steps once to apply it; returns the tick it applied on (the tick its events carry). */
function apply(world: World, command: Command): number {
  const { tick } = selectClock(world);
  enqueueCommand(world, command);
  step(world);
  return tick;
}

const placeMine = (tile: Point): Command => ({ type: 'placeMine', x: tile.x, y: tile.y });

describe('Extraction', () => {
  it('pays MINE_YIELD gold every MINE_INTERVAL_TICKS, the first one interval after the mine is built, with an event each time', () => {
    const world = quietGame();
    const built = apply(world, placeMine(DEPOSIT_TILE));
    expect(selectHud(world).gold).toBe(STARTING_GOLD - MINE_COST);

    const events: GameEvent[] = [];
    for (let i = 0; i < 3 * MINE_INTERVAL_TICKS; i++) {
      step(world);
      events.push(...produced(world));
    }

    const [mine] = [...world.query(Extractor)].map(([entity]) => entity);
    expect(events).toEqual(
      [1, 2, 3].map((n) => ({
        type: 'resourceProduced',
        entity: mine,
        resource: 'gold',
        amount: MINE_YIELD,
        x: DEPOSIT_TILE.x + 0.5,
        y: DEPOSIT_TILE.y + 0.5,
        tick: built + n * MINE_INTERVAL_TICKS,
      })),
    );
    expect(selectHud(world).gold).toBe(STARTING_GOLD - MINE_COST + 3 * MINE_YIELD);
  });

  it('pays on the same ticks at ×4 as at ×1: the interval is game time', () => {
    const normal = quietGame();
    const built = apply(normal, placeMine(DEPOSIT_TILE));

    const fast = quietGame();
    apply(fast, { type: 'setSpeed', speed: 4 });
    const fastBuilt = apply(fast, placeMine(DEPOSIT_TILE));
    expect(selectClock(fast).speed).toBe(4);

    const steps = 2 * MINE_INTERVAL_TICKS + 1;
    expect(payoutTicks(normal, steps).map((tick) => tick - built)).toEqual([MINE_INTERVAL_TICKS, 2 * MINE_INTERVAL_TICKS]);
    expect(payoutTicks(fast, steps).map((tick) => tick - fastBuilt)).toEqual([MINE_INTERVAL_TICKS, 2 * MINE_INTERVAL_TICKS]);
  });

  it('holds while paused: a mine built while paused pays nothing until one interval of play after resuming', () => {
    const world = quietGame();
    apply(world, { type: 'togglePause' });
    const built = apply(world, placeMine(DEPOSIT_TILE));

    expect(payoutTicks(world, 3 * MINE_INTERVAL_TICKS)).toEqual([]);
    expect(selectClock(world).tick).toBe(built);
    expect(selectHud(world).gold).toBe(STARTING_GOLD - MINE_COST);

    apply(world, { type: 'togglePause' });
    expect(payoutTicks(world, MINE_INTERVAL_TICKS)).toEqual([built + MINE_INTERVAL_TICKS]);
  });

  it('holds a running mine across a pause, then carries on where it left off', () => {
    const world = quietGame();
    const built = apply(world, placeMine(DEPOSIT_TILE));
    payoutTicks(world, 100);
    apply(world, { type: 'togglePause' });
    expect(payoutTicks(world, 2 * MINE_INTERVAL_TICKS)).toEqual([]);
    apply(world, { type: 'togglePause' });

    expect(payoutTicks(world, MINE_INTERVAL_TICKS)).toEqual([built + MINE_INTERVAL_TICKS]);
  });

  it('pays two mines twice: one event and one MINE_YIELD each, every interval', () => {
    const world = quietGame();
    const second: Point = { x: DEPOSIT_TILE.x + 1, y: DEPOSIT_TILE.y };
    const deposit = world.create();
    world.add(deposit, Position, { x: second.x + 0.5, y: second.y + 0.5 });
    world.add(deposit, Deposit, { resource: 'gold' });

    enqueueCommand(world, placeMine(DEPOSIT_TILE));
    const built = apply(world, placeMine(second));
    expect(selectHud(world).gold).toBe(STARTING_GOLD - 2 * MINE_COST);

    const at = built + MINE_INTERVAL_TICKS;
    expect(payoutTicks(world, MINE_INTERVAL_TICKS)).toEqual([at, at]);
    expect(selectHud(world).gold).toBe(STARTING_GOLD - 2 * MINE_COST + 2 * MINE_YIELD);
  });

  it('is deterministic: the same seed and commands give the same gold on every tick', () => {
    function run(): { gold: number[]; world: string } {
      const world = createWorld({ seed: 7 });
      setupGame(world);
      const gold: number[] = [];
      for (let i = 0; i < 4 * MINE_INTERVAL_TICKS; i++) {
        if (i === 60) enqueueCommand(world, placeMine(DEPOSIT_TILE));
        if (i === 400) enqueueCommand(world, { type: 'setSpeed', speed: 4 });
        step(world);
        gold.push(selectHud(world).gold);
      }
      return { gold, world: serialize(world) };
    }

    const first = run();
    expect(run()).toEqual(first);
    expect(first.gold.at(-1)).not.toBe(STARTING_GOLD);
  });
});

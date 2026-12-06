import { describe, expect, it } from 'vitest';
import { MINE_COST, STARTING_GOLD } from '../../src/sim/config.ts';
import {
  createWorld,
  Deposit,
  enqueueCommand,
  Extractor,
  inFog,
  Position,
  Selectable,
  selectBuild,
  selectSelection,
  setupGame,
  step,
  type Entity,
  type World,
} from '../../src/sim/index.ts';
import { mapDeposits } from './startMap.ts';

// Acceptance criteria from #293 (scenario: #297), seed 1: deposits and mines are Selectable, and the selection
// describes them.
const SEED = 1;

function newGame(seed = SEED): World {
  const world = createWorld({ seed });
  setupGame(world);
  return world;
}

function select(world: World, entity: Entity | null): void {
  enqueueCommand(world, { type: 'select', entity });
  step(world);
}

function deposits(world: World): Entity[] {
  return [...world.query(Deposit)].map(([entity]) => entity);
}

/** A new game's one deposit out of the fog: the start region's. Every other region's starts locked (#571). */
function startDeposit(world: World): Entity {
  const [deposit, ...rest] = deposits(world).filter((entity) => !inFog(world, world.get(entity, Position) ?? { x: -1, y: -1 }));
  if (deposit === undefined || rest.length > 0) throw new Error(`expected one deposit out of the fog, found ${rest.length + (deposit === undefined ? 0 : 1)}`);
  return deposit;
}

function placeMineOn(world: World, deposit: Entity): Entity {
  const position = world.get(deposit, Position);
  if (position === undefined) throw new Error('deposit has no position');
  enqueueCommand(world, { type: 'placeMine', x: Math.floor(position.x), y: Math.floor(position.y) });
  step(world);
  const [mine, ...rest] = [...world.query(Extractor)].map(([entity]) => entity);
  if (mine === undefined || rest.length > 0) throw new Error('expected exactly one mine');
  return mine;
}

describe('selectable deposits and mines', () => {
  it('makes every deposit of a set-up game Selectable, a free gold deposit, for any seed (a restart is a new world)', () => {
    for (const seed of [SEED, 2, 3]) {
      const world = newGame(seed);
      const all = deposits(world);
      expect(all).toHaveLength(mapDeposits(world).length);
      for (const deposit of all) {
        expect(world.has(deposit, Selectable), `seed ${seed}, deposit ${deposit}`).toBe(true);
        // A deposit in a locked region is in the fog, where `select` is ignored (`src/sim/utils/regions.test.ts`).
        if (inFog(world, world.get(deposit, Position) ?? { x: -1, y: -1 })) continue;
        select(world, deposit);
        expect(selectSelection(world)).toMatchObject({ entity: deposit, deposit: { resource: 'gold', mined: false } });
      }
    }
  });

  it('describes a selected deposit as a deposit only: no range ring, stats, enemy or mine', () => {
    const world = newGame();
    const deposit = startDeposit(world);
    const position = world.get(deposit, Position);
    select(world, deposit);
    expect(selectSelection(world)).toEqual({
      entity: deposit,
      x: position?.x,
      y: position?.y,
      range: null,
      stats: null,
      enemy: null,
      deposit: { resource: 'gold', mined: false },
      mine: null,
    });
  });

  it('makes a mine built on the deposit Selectable, paying 1 gold every 5 seconds, and marks the deposit mined', () => {
    const world = newGame();
    const deposit = startDeposit(world);
    const mine = placeMineOn(world, deposit);
    expect(selectBuild(world).gold).toBe(STARTING_GOLD - MINE_COST);
    expect(world.has(mine, Selectable)).toBe(true);

    select(world, mine);
    const position = world.get(mine, Position);
    expect(selectSelection(world)).toEqual({
      entity: mine,
      x: position?.x,
      y: position?.y,
      range: null,
      stats: null,
      enemy: null,
      deposit: null,
      mine: { resource: 'gold', amount: 1, secondsPerPayout: 5 },
    });

    select(world, deposit);
    expect(selectSelection(world)).toMatchObject({ entity: deposit, deposit: { resource: 'gold', mined: true }, mine: null });
  });

  it('keeps a selected deposit selected through a mine build, which turns it mined', () => {
    const world = newGame();
    const deposit = startDeposit(world);
    select(world, deposit);
    placeMineOn(world, deposit);
    expect(selectSelection(world)).toMatchObject({ entity: deposit, deposit: { resource: 'gold', mined: true } });
  });

  it('selects a deposit and deselects it through commands, and switches between deposit and mine', () => {
    const world = newGame();
    const deposit = startDeposit(world);

    select(world, deposit);
    expect(selectSelection(world)?.entity).toBe(deposit);
    select(world, null);
    expect(selectSelection(world)).toBeNull();

    const mine = placeMineOn(world, deposit);
    select(world, mine);
    expect(selectSelection(world)?.entity).toBe(mine);
    select(world, deposit);
    expect(selectSelection(world)?.entity).toBe(deposit);
    select(world, null);
    expect(selectSelection(world)).toBeNull();
  });
});

import { describe, expect, it } from 'vitest';
import { enqueueCommand, type Command } from '../commands.ts';
import { Deposit, Enemy, Extractor, PathProgress, Position, Selectable, Tower } from '../components.ts';
import { STARTING_GOLD, type Point } from '../config.ts';
import type { Entity, World } from '../ecs/world.ts';
import type { GameEvent } from '../events.ts';
import { selectEvents, selectHud, selectMap, selectPlacement, selectRegions, selectSelection } from '../selectors.ts';
import { setupGame } from '../setup.ts';
import { Build, GameMap } from '../singletons.ts';
import { addDepositComponents } from './mine.ts';
import { createWorld, serialize, step } from '../world.ts';
import { inFog, UNLOCK_GOLD_PER_REGION, unlockCost } from './regions.ts';

// `FIRST_MAP` is 3×3 regions, row-major, with the start in the centre:
//   0 1 2
//   3 4 5
//   6 7 8
const NORTH_WEST = 0;
const NORTH = 1;
const NORTH_EAST = 2;
const WEST = 3;
const START = 4;
const EAST = 5;
const SOUTH_WEST = 6;
const SOUTH = 7;
const SOUTH_EAST = 8;

function newWorld(gold = STARTING_GOLD): World {
  const world = createWorld({ seed: 1 });
  world.singleton(Build).gold = gold;
  return world;
}

function send(world: World, ...commands: Command[]): void {
  for (const command of commands) enqueueCommand(world, command);
  step(world);
}

function unlocked(world: World): boolean[] {
  return selectRegions(world).map((region) => region.unlocked);
}

function unlockEvents(world: World): GameEvent[] {
  return selectEvents(world).filter(({ type }) => type === 'regionUnlocked');
}

/** The centre of `region`'s tile `(x, y)`, region-local. */
function inRegion(world: World, region: number, x = 5, y = 5): Point {
  const { x: rx, y: ry } = selectMap(world).regions[region] ?? { x: -100, y: -100 };
  return { x: rx + x + 0.5, y: ry + y + 0.5 };
}

describe('Regions', () => {
  it('starts every new world with only the start region unlocked', () => {
    const world = newWorld();
    expect(selectMap(world).start).toBe(START);
    expect(unlocked(world)).toEqual([false, false, false, false, true, false, false, false, false]);
  });

  it('describes each region: its bounds, whether it is unlocked, whether it shares an edge with an unlocked one, and its cost', () => {
    const world = newWorld();
    const regions = selectRegions(world);
    expect(regions.map(({ x, y, size }) => ({ x, y, size }))).toEqual(selectMap(world).regions.map(({ x, y, size }) => ({ x, y, size })));
    expect(regions.map((region) => region.unlockable)).toEqual([false, true, false, true, false, true, false, true, false]);
    for (const region of regions) expect(region.cost).toEqual({ gold: UNLOCK_GOLD_PER_REGION });
  });
});

describe('unlockCost', () => {
  it('is 100 gold per region already unlocked, the start included', () => {
    const world = newWorld(10_000);
    expect(unlockCost(world, NORTH)).toEqual({ gold: 100 });
    send(world, { type: 'unlockRegion', region: NORTH });
    expect(unlockCost(world, NORTH_WEST)).toEqual({ gold: 200 });
    send(world, { type: 'unlockRegion', region: NORTH_WEST });
    expect(unlockCost(world, WEST)).toEqual({ gold: 300 });
    expect(selectRegions(world)[WEST]?.cost).toEqual({ gold: 300 });
  });
});

describe('unlockRegion', () => {
  it('pays the cost, unlocks the region and emits regionUnlocked with the tick it applied on', () => {
    const world = newWorld(250);
    const { tick } = selectHud(world);
    send(world, { type: 'unlockRegion', region: NORTH });
    expect(selectHud(world).gold).toBe(150);
    expect(unlocked(world)[NORTH]).toBe(true);
    expect(unlockEvents(world)).toEqual([{ type: 'regionUnlocked', region: NORTH, tick }]);

    // North-west now shares an edge with north, at twice the cost.
    expect(selectRegions(world)[NORTH_WEST]).toMatchObject({ unlockable: true, cost: { gold: 200 } });
    // 150 gold doesn't cover it: refused.
    send(world, { type: 'unlockRegion', region: NORTH_WEST });
    expect(selectHud(world).gold).toBe(150);
    expect(unlocked(world)[NORTH_WEST]).toBe(false);
    expect(unlockEvents(world)).toEqual([]);
  });

  it('unlocks with exactly the gold it costs, and applies in a paused step', () => {
    const world = newWorld(UNLOCK_GOLD_PER_REGION);
    send(world, { type: 'togglePause' });
    send(world, { type: 'unlockRegion', region: EAST });
    expect(unlocked(world)[EAST]).toBe(true);
    expect(selectHud(world).gold).toBe(0);
  });

  it.each([
    ['not sharing an edge with an unlocked region (a corner)', NORTH_WEST, 10_000],
    ['not sharing an edge with an unlocked region (the far corner)', SOUTH_EAST, 10_000],
    ['already unlocked', START, 10_000],
    ['not a region', 9, 10_000],
    ['not an index', 1.5, 10_000],
    ['negative', -1, 10_000],
    ['one gold short', NORTH, UNLOCK_GOLD_PER_REGION - 1],
  ])('changes nothing and emits nothing for a region %s', (_, region, gold) => {
    const world = newWorld(gold);
    const control = newWorld(gold);
    send(world, { type: 'unlockRegion', region });
    step(control);
    expect(serialize(world)).toBe(serialize(control));
    expect(unlockEvents(world)).toEqual([]);
  });

  it('opens no lane: the lanes, their schedule and every spawn are the same with every region unlocked', () => {
    function play(unlockEverything: boolean): { lanes: number[]; opened: GameEvent[]; lanesLive: number[] } {
      const world = createWorld({ seed: 1 });
      setupGame(world);
      // No tower, so no kill can make the two games differ.
      for (const [tower] of world.query(Tower)) world.destroy(tower);
      if (unlockEverything) {
        world.singleton(Build).gold = 100_000;
        for (let round = 0; round < 3; round++) {
          for (let region = 0; region < selectRegions(world).length; region++) enqueueCommand(world, { type: 'unlockRegion', region });
          step(world);
        }
        expect(unlocked(world).every(Boolean)).toBe(true);
      }
      const lanes = new Map<Entity, number>();
      const opened: GameEvent[] = [];
      const lanesLive: number[] = [];
      // Past wave 6, when the second lane opens.
      while (selectHud(world).wave < 7) {
        step(world);
        for (const [entity, , progress] of world.query(Enemy, PathProgress)) if (!lanes.has(entity)) lanes.set(entity, progress.lane);
        opened.push(...selectEvents(world).filter(({ type }) => type === 'laneOpened').map((event) => ({ ...event, tick: 0 })));
        lanesLive.push(selectHud(world).lanesLive);
      }
      return { lanes: [...lanes.values()], opened, lanesLive: [...new Set(lanesLive)] };
    }

    const locked = play(false);
    expect(new Set(locked.lanes)).toEqual(new Set([0, 1]));
    expect(locked.opened).toHaveLength(1);
    expect(play(true)).toEqual(locked);
  });
});

describe('inFog', () => {
  it('is true exactly in a locked region, at any point of its tiles, and false off the map', () => {
    const world = newWorld(10_000);
    const map = selectMap(world);
    const start = map.regions[START] ?? { x: 0, y: 0, size: 0 };
    expect(inFog(world, inRegion(world, START))).toBe(false);
    expect(inFog(world, inRegion(world, NORTH))).toBe(true);
    expect(inFog(world, inRegion(world, SOUTH_EAST))).toBe(true);
    // Either side of the start region's west edge.
    expect(inFog(world, { x: start.x, y: start.y + 3.5 })).toBe(false);
    expect(inFog(world, { x: start.x - 0.001, y: start.y + 3.5 })).toBe(true);
    expect(inFog(world, { x: -0.5, y: 3 })).toBe(false);
    expect(inFog(world, { x: map.width + 1, y: 3 })).toBe(false);

    send(world, { type: 'unlockRegion', region: NORTH });
    expect(inFog(world, inRegion(world, NORTH))).toBe(false);
  });
});

describe('the fog and building', () => {
  it("rejects either kind in a locked region with 'locked', deposits included, before any other reason", () => {
    const world = newWorld(0);
    const deposit = world.create();
    const tile = { x: (selectMap(world).regions[WEST]?.x ?? 0) + 6, y: (selectMap(world).regions[WEST]?.y ?? 0) + 6 };
    addDepositComponents((def, data) => world.add(deposit, def, data), 'gold', tile);
    expect(selectPlacement(world, tile, 'mine')).toEqual({ ok: false, reason: 'locked' });
    expect(selectPlacement(world, tile, 'tower')).toEqual({ ok: false, reason: 'locked' });
    expect(selectPlacement(world, { x: tile.x + 1, y: tile.y }, 'tower')).toEqual({ ok: false, reason: 'locked' });

    world.singleton(Build).gold = 10_000;
    send(world, { type: 'unlockRegion', region: WEST });
    expect(selectPlacement(world, tile, 'mine')).toEqual({ ok: true });
    expect(selectPlacement(world, tile, 'tower')).toEqual({ ok: false, reason: 'deposit' });
  });

  it('builds nothing and spends nothing on a placeTower or placeMine in a locked region', () => {
    const world = newWorld(10_000);
    const control = newWorld(10_000);
    const deposit = world.create();
    const controlDeposit = control.create();
    const tile = { x: (selectMap(world).regions[EAST]?.x ?? 0) + 6, y: (selectMap(world).regions[EAST]?.y ?? 0) + 6 };
    addDepositComponents((def, data) => world.add(deposit, def, data), 'gold', tile);
    addDepositComponents((def, data) => control.add(controlDeposit, def, data), 'gold', tile);
    send(world, { type: 'placeMine', ...tile }, { type: 'placeTower', x: tile.x + 1, y: tile.y });
    step(control);
    expect(serialize(world)).toBe(serialize(control));
  });
});

describe("FIRST_MAP's outer deposits (#571)", () => {
  it('can be mined once their region is unlocked, and not before', () => {
    const world = newWorld(100_000);
    setupGame(world);
    const { deposits, start, regions } = world.singleton(GameMap);
    const outer = deposits.filter(({ region }) => region !== start);
    expect(new Set(outer.map(({ region }) => region)).size).toBe(regions.length - 1);
    for (const { tile } of outer) expect(selectPlacement(world, tile, 'mine'), `deposit (${tile.x}, ${tile.y})`).toEqual({ ok: false, reason: 'locked' });
    send(world, ...outer.map(({ tile }): Command => ({ type: 'placeMine', ...tile })));
    expect([...world.query(Extractor)]).toEqual([]);

    // Sides first, so each corner shares an edge with an unlocked region when its turn comes.
    const order = [NORTH, WEST, EAST, SOUTH, NORTH_WEST, NORTH_EAST, SOUTH_WEST, SOUTH_EAST];
    for (const region of order) {
      send(world, { type: 'unlockRegion', region });
      expect(selectRegions(world)[region]?.unlocked, `region ${region}`).toBe(true);
      for (const { tile } of outer.filter((deposit) => deposit.region === region)) {
        const where = `deposit (${tile.x}, ${tile.y}) in region ${region}`;
        expect(selectPlacement(world, tile, 'mine'), where).toEqual({ ok: true });
        send(world, { type: 'placeMine', ...tile });
        const mined = [...world.query(Extractor, Position)].some(([, , at]) => Math.floor(at.x) === tile.x && Math.floor(at.y) === tile.y);
        expect(mined, where).toBe(true);
      }
    }
    expect([...world.query(Extractor)]).toHaveLength(outer.length);
  });
});

describe('the fog and selection', () => {
  function addSelectable(world: World, at: Point): Entity {
    const entity = world.create();
    world.add(entity, Position, { ...at });
    world.add(entity, Deposit, { resource: 'gold' });
    world.add(entity, Selectable, {});
    return entity;
  }

  it('ignores select for an entity in the fog, keeping the selection, and accepts it once its region is unlocked', () => {
    const world = newWorld(10_000);
    const near = addSelectable(world, inRegion(world, START));
    const fogged = addSelectable(world, inRegion(world, NORTH));
    send(world, { type: 'select', entity: near });
    send(world, { type: 'select', entity: fogged });
    expect(selectSelection(world)?.entity).toBe(near);

    send(world, { type: 'unlockRegion', region: NORTH }, { type: 'select', entity: fogged });
    expect(selectSelection(world)?.entity).toBe(fogged);
  });

  it('keeps the start region selectable to its edge, and the fog from the first tile across', () => {
    const world = newWorld();
    const start = selectMap(world).regions[START] ?? { x: 0, y: 0, size: 0 };
    const edge = addSelectable(world, { x: start.x + 0.5, y: start.y + 0.5 });
    const across = addSelectable(world, { x: start.x + 0.5, y: start.y - 0.5 });
    send(world, { type: 'select', entity: across });
    expect(selectSelection(world)).toBeNull();
    send(world, { type: 'select', entity: edge });
    expect(selectSelection(world)?.entity).toBe(edge);
  });
});

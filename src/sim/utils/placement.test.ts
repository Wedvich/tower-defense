import { describe, expect, it } from 'vitest';
import { enqueueCommand, type Command } from '../commands.ts';
import { Deposit, Extractor, Facing, Landing, Position, PreviousFacing, Renderable, Selectable, Tower } from '../components.ts';
import {
  MINE_COST,
  MINE_INTERVAL_TICKS,
  MINE_YIELD,
  STARTING_GOLD,
  TOWER_COST,
  TOWER_LANDING_TICKS,
  TOWER_TIERS,
  type Point,
} from '../config.ts';
import type { Entity, World } from '../ecs/world.ts';
import type { GameEvent } from '../events.ts';
import { selectBuild, selectClock, selectEvents, selectHud, selectMap, selectPlacement } from '../selectors.ts';
import { setupGame } from '../setup.ts';
import { TERRAIN_KINDS } from '../map/terrain.ts';
import { Build, GameMap, Regions, Spawner, Unlocks } from '../singletons.ts';
import { field, fieldWorld, MAP_DEPOSITS, START_DEPOSITS, START_TOWER_TILE } from '../systems/testing.ts';
import { serialize, step } from '../world.ts';
import { checkPlacement } from './placement.ts';
import { tierStats } from './tower.ts';

/** Off the path, one tile south of its top leg, and outside the starting tower's tile. */
const FREE_TILE: Point = field(5, 3);
/** On the start lane's top leg. */
const LANE_TILE: Point = field(0, 2);
/** The map every new world gets. */
const MAP = selectMap(fieldWorld());

/** A started game on the old U lane. */
function newGame(): World {
  const world = fieldWorld();
  setupGame(world);
  return world;
}

function place(world: World, tile: Point): void {
  enqueueCommand(world, { type: 'placeTower', x: tile.x, y: tile.y });
  step(world);
}

function towers(world: World): Entity[] {
  return [...world.query(Tower)].map(([entity]) => entity);
}

const DEPOSIT_TILE: Point = START_DEPOSITS[0]?.tile ?? { x: -1, y: -1 };

function placeMineAt(world: World, tile: Point): void {
  enqueueCommand(world, { type: 'placeMine', x: tile.x, y: tile.y });
  step(world);
}

function mines(world: World): Entity[] {
  return [...world.query(Extractor)].map(([entity]) => entity);
}

describe('checkPlacement', () => {
  it('allows a free tile on the map', () => {
    expect(checkPlacement(newGame(), FREE_TILE, 'tower')).toEqual({ ok: true });
  });

  it.each<[string, Point]>([
    ['west of the map', { x: -1, y: 5 }],
    ['north of the map', { x: 5, y: -1 }],
    ['at the east edge', { x: MAP.width, y: 5 }],
    ['at the south edge', { x: 5, y: MAP.height }],
    ['between tiles', { x: 5.5, y: 3 }],
    ['not a number', { x: Number.NaN, y: 3 }],
  ])('rejects a tile %s as offMap', (_, tile) => {
    expect(checkPlacement(newGame(), tile, 'tower')).toEqual({ ok: false, reason: 'offMap' });
  });

  it('accepts the far corner tiles of the old 16×13 field, and grass in the ring around the start region’s core', () => {
    const world = newGame();
    expect(checkPlacement(world, field(15, 0), 'tower')).toEqual({ ok: true });
    expect(checkPlacement(world, field(15, 12), 'tower')).toEqual({ ok: true });
    expect(checkPlacement(world, field(5, -1), 'tower')).toEqual({ ok: true });
  });

  it.each(['forest', 'mountain'] as const)('rejects every %s tile as terrain, for either kind, even with no gold', (kind) => {
    const world = newGame();
    world.singleton(Build).gold = 0;
    // Most of the map is in locked regions, whose `locked` comes first (#455); this is about the terrain under it.
    world.singleton(Regions).unlocked.fill(true);
    const tiles = MAP.terrain.flatMap((terrain, i) => (terrain === kind ? [{ x: i % MAP.width, y: Math.floor(i / MAP.width) }] : []));
    expect(tiles.length).toBeGreaterThan(0);
    for (const tile of tiles) {
      expect(checkPlacement(world, tile, 'tower')).toEqual({ ok: false, reason: 'terrain' });
      expect(checkPlacement(world, tile, 'mine')).toEqual({ ok: false, reason: 'terrain' });
    }
  });

  it('checks terrain before path: a lane tile under forest reports terrain', () => {
    const world = newGame();
    // Plants a forest under a lane tile. The map never changes in play; FIRST_MAP's build test keeps lanes off forest.
    const terrain = [...world.singleton(GameMap).terrain];
    terrain[LANE_TILE.y * MAP.width + LANE_TILE.x] = TERRAIN_KINDS.indexOf('forest');
    Object.assign(world.singleton(GameMap), { terrain });
    expect(checkPlacement(world, LANE_TILE, 'tower')).toEqual({ ok: false, reason: 'terrain' });
    expect(checkPlacement(newGame(), LANE_TILE, 'tower')).toEqual({ ok: false, reason: 'path' });
  });

  it('rejects every path tile as path', () => {
    const world = newGame();
    const tiles = selectMap(world).lanes.flatMap((lane) => lane.tiles);
    expect(tiles.length).toBeGreaterThan(0);
    for (const tile of tiles) expect(checkPlacement(world, tile, 'tower')).toEqual({ ok: false, reason: 'path' });
  });

  it('allows everything setupGame builds on FIELD_MAP: the starting tower, and a mine on every deposit', () => {
    const world = newGame();
    // Every region unlocked, so a deposit outside the start region is checked on its own merits, not reported `locked`.
    world.singleton(Regions).unlocked.fill(true);
    const { deposits } = world.singleton(GameMap);
    expect(deposits.length).toBeGreaterThan(0);
    for (const { tile } of deposits) expect(checkPlacement(world, tile, 'mine'), `deposit (${tile.x}, ${tile.y})`).toEqual({ ok: true });
    // With the starting tower gone, its tile is free: no deposit or anything else setupGame made is on it.
    const [tower] = towers(world);
    if (tower === undefined) throw new Error('setupGame built no tower');
    world.destroy(tower);
    expect(checkPlacement(world, START_TOWER_TILE, 'tower')).toEqual({ ok: true });
  });

  it("rejects the starting tower's tile as occupied", () => {
    expect(checkPlacement(newGame(), START_TOWER_TILE, 'tower')).toEqual({ ok: false, reason: 'occupied' });
  });

  it('rejects any tile as gold once gold is below the cost, but reports a worse reason first', () => {
    const world = newGame();
    world.singleton(Build).gold = TOWER_COST - 1;

    expect(checkPlacement(world, field(8, 6), 'tower')).toEqual({ ok: false, reason: 'gold' });
    expect(checkPlacement(world, START_TOWER_TILE, 'tower')).toEqual({ ok: false, reason: 'occupied' });
  });

  it('is what selectPlacement returns, for either kind', () => {
    const world = newGame();
    for (const tile of [FREE_TILE, LANE_TILE, START_TOWER_TILE, { x: -1, y: 0 }, DEPOSIT_TILE]) {
      expect(selectPlacement(world, tile)).toEqual(checkPlacement(world, tile, 'tower'));
      for (const kind of ['tower', 'mine'] as const) {
        expect(selectPlacement(world, tile, kind)).toEqual(checkPlacement(world, tile, kind));
      }
    }
  });

  it('rejects a tower on the gold deposit as deposit, even with no gold', () => {
    const world = newGame();
    expect(checkPlacement(world, DEPOSIT_TILE, 'tower')).toEqual({ ok: false, reason: 'deposit' });
    world.singleton(Build).gold = 0;
    expect(checkPlacement(world, DEPOSIT_TILE, 'tower')).toEqual({ ok: false, reason: 'deposit' });
  });

  it('allows a mine only on a free gold deposit', () => {
    const world = newGame();
    expect(checkPlacement(world, DEPOSIT_TILE, 'mine')).toEqual({ ok: true });
    for (const tile of [FREE_TILE, LANE_TILE, START_TOWER_TILE]) {
      expect(checkPlacement(world, tile, 'mine')).toEqual({ ok: false, reason: 'noDeposit' });
    }
    expect(checkPlacement(world, { x: -1, y: 0 }, 'mine')).toEqual({ ok: false, reason: 'offMap' });
    expect(checkPlacement(world, DEPOSIT_TILE, 'mine', 'basic', [DEPOSIT_TILE])).toEqual({ ok: false, reason: 'occupied' });

    placeMineAt(world, DEPOSIT_TILE);
    expect(checkPlacement(world, DEPOSIT_TILE, 'mine')).toEqual({ ok: false, reason: 'occupied' });
    expect(checkPlacement(world, DEPOSIT_TILE, 'tower')).toEqual({ ok: false, reason: 'deposit' });
  });

  it('rejects a mine as gold below MINE_COST, after the deposit reasons', () => {
    const world = newGame();
    world.singleton(Build).gold = MINE_COST - 1;
    expect(checkPlacement(world, DEPOSIT_TILE, 'mine')).toEqual({ ok: false, reason: 'gold' });
    expect(checkPlacement(world, FREE_TILE, 'mine')).toEqual({ ok: false, reason: 'noDeposit' });
    world.singleton(Build).gold = MINE_COST;
    expect(checkPlacement(world, DEPOSIT_TILE, 'mine')).toEqual({ ok: true });
  });
});

describe('placeMine', () => {
  it('builds a Selectable gold mine on the deposit at once for MINE_COST: no landing, first payout one interval on', () => {
    const world = newGame();
    const { tick } = selectClock(world);

    placeMineAt(world, DEPOSIT_TILE);

    expect(selectHud(world).gold).toBe(STARTING_GOLD - MINE_COST);
    const [mine, ...more] = mines(world);
    if (mine === undefined) throw new Error('no mine');
    expect(more).toEqual([]);
    expect(world.get(mine, Position)).toEqual({ x: DEPOSIT_TILE.x + 0.5, y: DEPOSIT_TILE.y + 0.5 });
    expect(world.get(mine, Renderable)).toEqual({ assetId: 'mine.gold' });
    expect(world.get(mine, Extractor)).toEqual({
      resource: 'gold',
      amount: MINE_YIELD,
      intervalTicks: MINE_INTERVAL_TICKS,
      nextPayoutTick: tick + MINE_INTERVAL_TICKS,
    });
    expect(world.has(mine, Landing)).toBe(false);
    expect(world.has(mine, Selectable)).toBe(true);
    expect(selectBuild(world).pending).toBeNull();
  });

  it.each<[string, Point, number]>([
    ['on grass', FREE_TILE, STARTING_GOLD],
    ['on the path', LANE_TILE, STARTING_GOLD],
    ['on the starting tower', START_TOWER_TILE, STARTING_GOLD],
    ['off the map', { x: MAP.width, y: 0 }, STARTING_GOLD],
    ['on the deposit one gold short', DEPOSIT_TILE, MINE_COST - 1],
  ])('changes nothing %s', (_, tile, gold) => {
    const world = newGame();
    world.singleton(Build).gold = gold;
    const before = newGame();
    before.singleton(Build).gold = gold;
    step(before);

    placeMineAt(world, tile);

    expect(serialize(world)).toBe(serialize(before));
  });

  it('builds one mine and charges once for two placeMine commands on the deposit, in one step or two', () => {
    const sameStep = newGame();
    enqueueCommand(sameStep, { type: 'placeMine', x: DEPOSIT_TILE.x, y: DEPOSIT_TILE.y });
    enqueueCommand(sameStep, { type: 'placeMine', x: DEPOSIT_TILE.x, y: DEPOSIT_TILE.y });
    step(sameStep);
    expect(mines(sameStep)).toHaveLength(1);
    expect(selectHud(sameStep).gold).toBe(STARTING_GOLD - MINE_COST);

    const twoSteps = newGame();
    placeMineAt(twoSteps, DEPOSIT_TILE);
    placeMineAt(twoSteps, DEPOSIT_TILE);
    expect(mines(twoSteps)).toHaveLength(1);
    expect(selectHud(twoSteps).gold).toBe(STARTING_GOLD - MINE_COST);
  });

  it('applies in a paused step without advancing the tick', () => {
    const world = newGame();
    enqueueCommand(world, { type: 'togglePause' });
    step(world);
    const { tick } = selectClock(world);

    placeMineAt(world, DEPOSIT_TILE);

    expect(selectClock(world)).toMatchObject({ paused: true, tick });
    expect(mines(world)).toHaveLength(1);
  });
});

describe('placeTower', () => {
  it('starts every new world with 50 gold, and charges 50 per tower', () => {
    const world = newGame();
    expect(selectHud(world)).toMatchObject({ gold: 50, towerCost: 50, towersLeft: 1 });
    place(world, FREE_TILE);
    expect(selectHud(world)).toMatchObject({ gold: 0, towersLeft: 0 });

    expect(selectHud(newGame())).toMatchObject({ gold: STARTING_GOLD, towersLeft: 1 });
  });

  it('charges exactly the cost and places when gold equals it, rejects as gold one short and changes nothing', () => {
    const exact = newGame();
    exact.singleton(Build).gold = TOWER_COST;
    place(exact, FREE_TILE);
    expect(towers(exact)).toHaveLength(2);
    expect(selectHud(exact).gold).toBe(0);

    const short = newGame();
    short.singleton(Build).gold = TOWER_COST - 1;
    expect(selectPlacement(short, FREE_TILE)).toEqual({ ok: false, reason: 'gold' });
    place(short, FREE_TILE);
    expect(towers(short)).toHaveLength(1);
    expect(selectHud(short).gold).toBe(TOWER_COST - 1);
  });

  it('builds a pending tower at the tile centre, with the starting tower’s components plus Landing and no Selectable', () => {
    const world = newGame();
    const [starting] = towers(world);
    if (starting === undefined) throw new Error('no starting tower');

    place(world, FREE_TILE);

    expect(selectHud(world).gold).toBe(STARTING_GOLD - TOWER_COST);
    const placed = towers(world).find((entity) => entity !== starting);
    if (placed === undefined) throw new Error('no tower placed');
    expect(world.get(placed, Position)).toEqual({ x: FREE_TILE.x + 0.5, y: FREE_TILE.y + 0.5 });
    expect(world.has(placed, Selectable)).toBe(false);
    expect(world.get(placed, Landing)).toEqual({ elapsedTicks: 0, durationTicks: TOWER_LANDING_TICKS });
    expect(world.get(placed, Tower)).toEqual(world.get(starting, Tower));
    expect(world.get(placed, Facing)).toEqual(world.get(starting, Facing));
    expect(world.get(placed, PreviousFacing)).toEqual(world.get(starting, PreviousFacing));
    expect(world.get(placed, Renderable)).toEqual(world.get(starting, Renderable));
  });

  it.each<[string, Point]>([
    ['off the map', { x: MAP.width, y: 0 }],
    ['between tiles', { x: 5.5, y: 3 }],
    ['on the path', LANE_TILE],
    ['on the starting tower', START_TOWER_TILE],
  ])('changes nothing on a tile %s', (_, tile) => {
    const world = newGame();
    const before = newGame();
    step(before);

    place(world, tile);

    expect(serialize(world)).toBe(serialize(before));
  });

  it('changes nothing once the gold is spent', () => {
    const world = newGame();
    place(world, FREE_TILE);
    const count = towers(world).length;

    place(world, field(8, 6));

    expect(towers(world)).toHaveLength(count);
    expect(selectHud(world).gold).toBe(0);
  });

  it('with gold for one, builds only one tower from two placeTower commands in the same step', () => {
    const world = newGame();
    enqueueCommand(world, { type: 'placeTower', x: FREE_TILE.x, y: FREE_TILE.y });
    enqueueCommand(world, { type: 'placeTower', ...field(8, 6) });
    step(world);

    expect(towers(world)).toHaveLength(2);
    expect(selectHud(world).gold).toBe(0);
  });

  it('with gold for two, builds and charges both from two placeTower commands on different tiles in one step', () => {
    const world = newGame();
    world.singleton(Build).gold = 2 * TOWER_COST;
    enqueueCommand(world, { type: 'placeTower', x: FREE_TILE.x, y: FREE_TILE.y });
    enqueueCommand(world, { type: 'placeTower', ...field(8, 6) });
    step(world);

    expect(towers(world)).toHaveLength(3);
    expect(selectHud(world).gold).toBe(0);
  });

  it('with gold for two, builds one tower and charges once from two placeTower commands on the same tile in one step', () => {
    const world = newGame();
    world.singleton(Build).gold = 2 * TOWER_COST;
    enqueueCommand(world, { type: 'placeTower', x: FREE_TILE.x, y: FREE_TILE.y });
    enqueueCommand(world, { type: 'placeTower', x: FREE_TILE.x, y: FREE_TILE.y });
    step(world);

    expect(towers(world)).toHaveLength(2);
    expect(selectHud(world).gold).toBe(TOWER_COST);
  });

  it('applies in a paused step without advancing the tick', () => {
    const world = newGame();
    enqueueCommand(world, { type: 'togglePause' });
    step(world);
    const { tick } = selectClock(world);

    place(world, FREE_TILE);

    expect(selectClock(world)).toMatchObject({ paused: true, tick });
    expect(towers(world)).toHaveLength(2);
  });

  it('builds a tower that plays: with no other tower, it kills enemies walking past', () => {
    const world = fieldWorld();
    world.singleton(Spawner).nextSpawnTick = 1;
    place(world, FREE_TILE);

    const events: GameEvent[] = [];
    for (let i = 0; i < 900; i++) {
      step(world);
      events.push(...selectEvents(world));
    }

    expect(events.some((event) => event.type === 'enemyHit')).toBe(true);
    expect(events.some((event) => event.type === 'enemyKilled')).toBe(true);
  });
});

describe('selectBuild', () => {
  it('describes the tower placeTower builds, with nothing pending', () => {
    const world = newGame();
    const [starting] = towers(world);
    if (starting === undefined) throw new Error('no starting tower');

    expect(selectBuild(world)).toEqual({
      gold: STARTING_GOLD,
      towerCost: TOWER_COST,
      towersLeft: 1,
      assetId: world.get(starting, Renderable)?.assetId,
      range: world.get(starting, Tower)?.range,
      cost: TOWER_COST,
      unlocked: true,
      pending: null,
    });
    expect(selectBuild(world, 'tower')).toEqual(selectBuild(world));
    place(world, FREE_TILE);
    expect(selectBuild(world)).toMatchObject({ gold: 0, towersLeft: 0 });
  });

  it('describes the gold mine placeMine builds: its model and cost, no range, and the same gold view', () => {
    const world = newGame();
    expect(selectBuild(world, 'mine')).toEqual({ ...selectBuild(world), assetId: 'mine.gold', range: 0, cost: MINE_COST });
  });

  it('counts the towers gold affords, rounded down, in both views', () => {
    const world = newGame();
    for (const [gold, towersLeft] of [
      [0, 0],
      [TOWER_COST - 1, 0],
      [3 * TOWER_COST - 1, 2],
      [3 * TOWER_COST, 3],
    ] as const) {
      world.singleton(Build).gold = gold;
      expect(selectBuild(world)).toMatchObject({ gold, towerCost: TOWER_COST, towersLeft });
      expect(selectHud(world)).toMatchObject({ gold, towerCost: TOWER_COST, towersLeft });
    }
  });
});

describe('setupGame', () => {
  it('keeps the starting tower at the centre of its tile, landed, Selectable and free', () => {
    const world = newGame();
    const [starting] = towers(world);
    if (starting === undefined) throw new Error('no starting tower');
    expect(world.get(starting, Position)).toEqual({ x: START_TOWER_TILE.x + 0.5, y: START_TOWER_TILE.y + 0.5 });
    expect(world.has(starting, Landing)).toBe(false);
    expect(world.has(starting, Selectable)).toBe(true);
    expect(selectHud(world).gold).toBe(STARTING_GOLD);
  });

  it('puts one deposit per map deposit at its tile centre, drawn as deposit.<resource>, on grass apart from the tower', () => {
    const world = newGame();
    const deposits = [...world.query(Deposit, Position, Renderable)].map(([, deposit, position, renderable]) => ({
      deposit,
      position,
      renderable,
    }));
    expect(deposits).toEqual(
      MAP_DEPOSITS.map(({ resource, tile }) => ({
        deposit: { resource },
        position: { x: tile.x + 0.5, y: tile.y + 0.5 },
        renderable: { assetId: `deposit.${resource}` },
      })),
    );
    expect(START_DEPOSITS.map(({ resource, tile }) => ({ resource, tile }))).toEqual([{ resource: 'gold', tile: DEPOSIT_TILE }]);
    expect(DEPOSIT_TILE).not.toEqual(START_TOWER_TILE);
    expect(selectMap(world).lanes.flatMap((lane) => lane.tiles)).not.toContainEqual(DEPOSIT_TILE);
  });
});

describe('placeTower with a tower type', () => {
  function placedTowers(world: World, starting: readonly Entity[]): Entity[] {
    return towers(world).filter((entity) => !starting.includes(entity));
  }

  function withoutAcid(world: World): World {
    const unlocks = world.singleton(Unlocks);
    unlocks.granted = unlocks.granted.filter((id) => id !== 'tower.acid');
    return world;
  }

  it('builds an acid tower at its base tier for its cost, pending like any tower', () => {
    const world = newGame();
    const starting = towers(world);
    expect(selectBuild(world, 'tower', 'acid')).toMatchObject({
      assetId: TOWER_TIERS.acid.assetId,
      cost: 50,
      range: tierStats('acid').range,
      unlocked: true,
    });

    enqueueCommand(world, { type: 'placeTower', ...FREE_TILE, tower: 'acid' });
    step(world);

    const [acid] = placedTowers(world, starting);
    if (acid === undefined) throw new Error('no acid tower placed');
    expect(selectHud(world).gold).toBe(STARTING_GOLD - 50);
    expect(world.get(acid, Tower)).toMatchObject({ tier: 'acid', ...tierStats('acid') });
    expect(world.get(acid, Renderable)?.assetId).toBe(TOWER_TIERS.acid.assetId);
    expect(world.get(acid, Landing)).toEqual({ elapsedTicks: 0, durationTicks: TOWER_LANDING_TICKS });
  });

  it('builds a basic tower when the command names no type', () => {
    const world = newGame();
    const starting = towers(world);
    place(world, FREE_TILE);
    const [basic] = placedTowers(world, starting);
    if (basic === undefined) throw new Error('no tower placed');
    expect(world.get(basic, Tower)).toMatchObject({ tier: 'basic', ...tierStats('basic') });
    expect(selectBuild(world)).toEqual(selectBuild(world, 'tower', 'basic'));
  });

  it('refunds the acid tower’s cost when its pending build is cancelled', () => {
    const world = newGame();
    world.singleton(Build).gold = 70;
    const starting = towers(world);
    enqueueCommand(world, { type: 'togglePause' });
    enqueueCommand(world, { type: 'placeTower', ...FREE_TILE, tower: 'acid' });
    step(world);
    const [acid] = placedTowers(world, starting);
    if (acid === undefined) throw new Error('no acid tower placed');
    expect(selectHud(world).gold).toBe(70 - TOWER_TIERS.acid.cost);

    enqueueCommand(world, { type: 'cancelTower', entity: acid });
    step(world);

    expect(world.exists(acid)).toBe(false);
    expect(selectHud(world).gold).toBe(70);
  });

  it('refuses an acid tower as notUnlocked in a world without tower.acid, after the tile and before gold', () => {
    const world = withoutAcid(newGame());
    expect(selectBuild(world, 'tower', 'acid').unlocked).toBe(false);
    expect(selectPlacement(world, FREE_TILE, 'tower', 'acid')).toEqual({ ok: false, reason: 'notUnlocked' });
    expect(selectPlacement(world, LANE_TILE, 'tower', 'acid')).toEqual({ ok: false, reason: 'path' });

    enqueueCommand(world, { type: 'placeTower', ...FREE_TILE, tower: 'acid' });
    step(world);
    expect(towers(world)).toHaveLength(1);
    expect(selectHud(world).gold).toBe(STARTING_GOLD);

    world.singleton(Build).gold = 0;
    expect(selectPlacement(world, FREE_TILE, 'tower', 'acid')).toEqual({ ok: false, reason: 'notUnlocked' });
    expect(selectPlacement(world, FREE_TILE, 'tower', 'basic')).toEqual({ ok: false, reason: 'gold' });
    expect(selectBuild(world, 'tower', 'basic').unlocked).toBe(true);
    expect(selectBuild(world, 'mine').unlocked).toBe(true);
  });

  it('ignores a placeTower naming no real tower type, as a replay or the debug hook could send', () => {
    const world = newGame();
    const command: Command = JSON.parse(JSON.stringify({ type: 'placeTower', ...FREE_TILE, tower: 'nonesuch' }));
    enqueueCommand(world, command);
    step(world);
    expect(towers(world)).toHaveLength(1);
    expect(selectHud(world).gold).toBe(STARTING_GOLD);
  });
});


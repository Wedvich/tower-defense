import { describe, expect, it } from 'vitest';
import { CRATER_RING, CRATER_SIZE, STARTING_GOLD, TOWER_COST, TOWER_LANDING_TICKS } from '../../src/sim/config.ts';
import {
  createWorld,
  enqueueCommand,
  Landing,
  Projectile,
  selectBuild,
  selectEvents,
  selectHud,
  selectMap,
  selectPlacement,
  serialize,
  setupGame,
  step,
  type BuildKind,
  type Command,
  type Entity,
  type Point,
  type World,
} from '../../src/sim/index.ts';
import { field, unlockAll } from './startMap.ts';

// Acceptance criteria from #103, seed 1 and the default map. `tower-landing.test.ts` (#99) already covers the drop
// itself, cancelling at each stage and the same-step pause; this suite covers what placing accepts and rejects, the
// whole paused build from placement to first shot, moving a pending tower, and a new world.
const SEED = 1;
/** Gold left once the starting budget has bought a tower. */
const SPENT = STARTING_GOLD - TOWER_COST;
/** Every new world has the same map; tiles below are read from this one's, offset from the start region. */
const MAP_WORLD = createWorld({ seed: SEED });
const MAP = selectMap(MAP_WORLD);
/**
 * Beside the west lane in the west region, where it comes out of the forest pass, so grunts walk into range soon after
 * the tower lands. Since #448 the lane crosses the start region's edge more than 19 tiles in, too late for that. The
 * west region is locked in a new game, so `newGame` unlocks it (#455).
 */
const BY_THE_PASS: Point = field(MAP_WORLD, { x: -12, y: 5 });
/** Another free tile, inside the south lane's arm. */
const INSIDE_THE_SOUTH_ARM: Point = field(MAP_WORLD, { x: 13, y: 13 });
const STARTING_TOWER: Point = field(MAP_WORLD, { x: 3, y: 12 });
/** The crater's centre tile: its footprint and ring reach `CRATER_REACH` tiles out from it on either axis. */
const CRATER: Point = field(MAP_WORLD, { x: 10, y: 10 });
const CRATER_REACH = (CRATER_SIZE - 1) / 2 + CRATER_RING;

function newGame(): World {
  const world = createWorld({ seed: SEED });
  setupGame(world);
  unlockAll(world);
  return world;
}

function send(world: World, ...commands: Command[]): void {
  for (const command of commands) enqueueCommand(world, command);
  step(world);
}

function steps(world: World, n: number): void {
  for (let i = 0; i < n; i++) step(world);
}

function pausedGame(): World {
  const world = newGame();
  send(world, { type: 'togglePause' });
  return world;
}

function pending(world: World): Entity {
  const tower = selectBuild(world).pending;
  if (tower === null) throw new Error('no pending tower');
  return tower.entity;
}

function shotsFrom(world: World, tower: Entity): number {
  let shots = 0;
  for (const [, projectile] of world.query(Projectile)) if (projectile.source === tower) shots++;
  return shots;
}

describe('placeTower rejections (#103)', () => {
  const rejected: readonly [string, Point, string][] = [
    ['west of the map', { x: -1, y: STARTING_TOWER.y }, 'offMap'],
    ['east of the map', { x: MAP.width, y: STARTING_TOWER.y }, 'offMap'],
    ['north of the map', { x: STARTING_TOWER.x, y: -1 }, 'offMap'],
    ['south of the map', { x: STARTING_TOWER.x, y: MAP.height }, 'offMap'],
    ['between tiles', field(MAP_WORLD, { x: 4.5, y: 13 }), 'offMap'],
    ['on the path entrance', field(MAP_WORLD, { x: 0, y: 13 }), 'path'],
    ['on the path corner', field(MAP_WORLD, { x: 2, y: 13 }), 'path'],
    ['on the path north leg', field(MAP_WORLD, { x: 3, y: 10 }), 'path'],
    ['on the path’s last tile before the crater’s ring', field(MAP_WORLD, { x: 7, y: 10 }), 'path'],
    ['on the path exit, on the crater’s ring', field(MAP_WORLD, { x: 8, y: 10 }), 'crater'],
    ['on a dormant lane (north)', field(MAP_WORLD, { x: 10, y: 3 }), 'path'],
    ["on the starting tower's tile", STARTING_TOWER, 'occupied'],
  ];

  it.each(rejected)('changes nothing %s, running or paused', (_, tile, reason) => {
    for (const paused of [false, true]) {
      const control = paused ? pausedGame() : newGame();
      const placed = paused ? pausedGame() : newGame();
      expect(selectPlacement(placed, tile)).toEqual({ ok: false, reason });

      send(placed, { type: 'placeTower', ...tile });
      step(control);
      expect(serialize(placed)).toBe(serialize(control));
      expect(selectBuild(placed)).toMatchObject({ gold: STARTING_GOLD, pending: null });
    }
  });

  it('changes nothing without the gold for another tower, whether the first tower is pending or landed', () => {
    const world = pausedGame();
    send(world, { type: 'placeTower', ...BY_THE_PASS });
    expect(selectPlacement(world, INSIDE_THE_SOUTH_ARM)).toEqual({ ok: false, reason: 'gold' });

    const before = serialize(world);
    send(world, { type: 'placeTower', ...INSIDE_THE_SOUTH_ARM });
    // A paused step changes nothing but the commands it applies.
    expect(serialize(world)).toBe(before);

    send(world, { type: 'togglePause' });
    steps(world, TOWER_LANDING_TICKS + 1);
    expect(selectBuild(world)).toMatchObject({ gold: SPENT, pending: null });

    const towers = (): number => [...world.query(Landing)].length;
    send(world, { type: 'placeTower', ...INSIDE_THE_SOUTH_ARM });
    expect(selectBuild(world)).toMatchObject({ gold: SPENT, pending: null });
    expect(towers()).toBe(0);
    expect(selectPlacement(world, INSIDE_THE_SOUTH_ARM)).toEqual({ ok: false, reason: 'gold' });
  });

  it('builds only the first of two placements sent in one step', () => {
    const world = pausedGame();
    send(world, { type: 'placeTower', ...BY_THE_PASS }, { type: 'placeTower', ...INSIDE_THE_SOUTH_ARM });
    expect(selectBuild(world)).toMatchObject({ gold: SPENT, pending: { tile: BY_THE_PASS } });
    expect([...world.query(Landing)]).toHaveLength(1);
  });
});

describe('the crater (#449)', () => {
  /** Every tile of the crater's footprint and ring, row by row. */
  const craterTiles: Point[] = [];
  for (let dy = -CRATER_REACH; dy <= CRATER_REACH; dy++) {
    for (let dx = -CRATER_REACH; dx <= CRATER_REACH; dx++) craterTiles.push({ x: CRATER.x + dx, y: CRATER.y + dy });
  }

  it.each(['tower', 'mine'] as const satisfies readonly BuildKind[])('refuses a %s on every tile of the crater’s footprint and ring with crater, and the command changes nothing', (kind) => {
    expect(craterTiles).toHaveLength(25);
    for (const tile of craterTiles) {
      const placed = newGame();
      const control = newGame();
      expect(selectPlacement(placed, tile, kind), `${tile.x}, ${tile.y}`).toEqual({ ok: false, reason: 'crater' });
      send(placed, { type: kind === 'tower' ? 'placeTower' : 'placeMine', ...tile });
      step(control);
      expect(serialize(placed)).toBe(serialize(control));
    }
  });

  it('allows a tower on grass right outside the ring on every side', () => {
    const world = newGame();
    const outside = [
      { x: CRATER.x - CRATER_REACH - 1, y: CRATER.y + 1 },
      { x: CRATER.x + CRATER_REACH + 1, y: CRATER.y + 1 },
      { x: CRATER.x + 1, y: CRATER.y - CRATER_REACH - 1 },
      { x: CRATER.x + 1, y: CRATER.y + CRATER_REACH + 1 },
    ];
    for (const tile of outside) expect(selectPlacement(world, tile), `${tile.x}, ${tile.y}`).toEqual({ ok: true });
  });
});

describe('building a tower while paused (#103)', () => {
  it('stays pending through 3,000 paused steps, then lands after unpause and fires only once landed', () => {
    const world = pausedGame();
    send(world, { type: 'placeTower', ...BY_THE_PASS });
    const tower = pending(world);
    const tick = selectHud(world).tick;

    steps(world, 3_000);
    expect(selectBuild(world).pending).toEqual({ entity: tower, tile: BY_THE_PASS });
    expect(selectHud(world)).toMatchObject({ tick, gold: SPENT });

    send(world, { type: 'togglePause' });
    let landedAt: number | null = null;
    for (let i = 0; i < 600 && shotsFrom(world, tower) === 0; i++) {
      step(world);
      if (selectEvents(world).some((event) => event.type === 'towerLanded' && event.entity === tower)) {
        expect(landedAt, 'lands once').toBeNull();
        landedAt = selectHud(world).tick;
      }
      if (landedAt === null) expect(shotsFrom(world, tower), `step ${i} before landing`).toBe(0);
    }

    // Same as `DROP_STEPS` in tower-landing.test.ts: the first running step only starts the drop.
    expect(landedAt).toBe(tick + TOWER_LANDING_TICKS + 1);
    expect(shotsFrom(world, tower)).toBeGreaterThan(0);
    expect(selectHud(world).tick).toBeGreaterThan(landedAt ?? Infinity);
  });
});

describe('moving a pending tower (#103, PR #125)', () => {
  it('moves in one step to a different tile: refunded, then spent again', () => {
    const world = pausedGame();
    send(world, { type: 'placeTower', ...BY_THE_PASS });
    const first = pending(world);

    send(world, { type: 'cancelTower', entity: first }, { type: 'placeTower', ...INSIDE_THE_SOUTH_ARM });
    expect(world.exists(first)).toBe(false);
    expect(selectBuild(world)).toMatchObject({ gold: SPENT, pending: { tile: INSIDE_THE_SOUTH_ARM } });
    expect([...world.query(Landing)]).toHaveLength(1);
  });

  it('refunds without rebuilding when re-placed on the same tile in one step, then re-places on the next', () => {
    const world = pausedGame();
    send(world, { type: 'placeTower', ...BY_THE_PASS });
    const first = pending(world);

    // The destroy is deferred, so the placement in the same step still sees the tile occupied.
    send(world, { type: 'cancelTower', entity: first }, { type: 'placeTower', ...BY_THE_PASS });
    expect(world.exists(first)).toBe(false);
    expect(selectBuild(world)).toMatchObject({ gold: STARTING_GOLD, pending: null });

    send(world, { type: 'placeTower', ...BY_THE_PASS });
    expect(selectBuild(world)).toMatchObject({ gold: SPENT, pending: { tile: BY_THE_PASS } });
  });
});

describe('a new world (#103)', () => {
  it('resets Build after the old world spent its tower, pending or landed', () => {
    const paused = pausedGame();
    send(paused, { type: 'placeTower', ...BY_THE_PASS });
    const running = newGame();
    send(running, { type: 'placeTower', ...BY_THE_PASS });
    steps(running, TOWER_LANDING_TICKS + 1);
    expect(selectBuild(paused).gold).toBe(SPENT);
    expect(selectBuild(running).gold).toBe(SPENT);

    const fresh = newGame();
    expect(selectBuild(fresh)).toMatchObject({ gold: STARTING_GOLD, pending: null });
    expect(selectPlacement(fresh, BY_THE_PASS)).toEqual({ ok: true });
    send(fresh, { type: 'placeTower', ...BY_THE_PASS });
    expect(selectBuild(fresh).gold).toBe(SPENT);
  });
});

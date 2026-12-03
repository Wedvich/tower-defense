import { describe, expect, it } from 'vitest';
import {
  createWorld,
  Facing,
  Position,
  Renderable,
  selectEvents,
  selectHud,
  selectVolcano,
  setupGame,
  step,
  type Entity,
  type GameEvent,
  type World,
} from '../../src/sim/index.ts';
import { Enemy } from '../../src/sim/components.ts';
import { CRATER_RING, CRATER_SIZE, ENEMY_SPEED, ENEMY_TYPES, PATH_CORNER_RADIUS, TICK_RATE, type Point } from '../../src/sim/config.ts';
import { selectMap } from '../../src/sim/selectors.ts';
import { pathLength } from '../../src/sim/utils/path.ts';
import { startLane } from './startMap.ts';
import { firstSpawns, spawnedBy, spawnSchedule } from './waveSchedule.ts';

// Waypoints from #448: the west lane, the first to open. Defaults from #5: a grunt's leak adds 1 to the volcano's meter (#438). Since #258 brutes come by seeded chance (brutes.test.ts), so checks on every
// enemy count `Enemy`, and grunt-specific ones watch the first enemy, a grunt on seed 1 (its first brute is 3rd).
// Walking and leaking are tested without the tower (#7), which would kill the grunts first. Since #274 enemies come in
// waves: one spawn every 1.5 s within a wave, then a break; spawn counts come from the schedule in waveSchedule.ts.
// The lane is written in world tiles: it spawns in the west region, enters the start region along row 35, turns north
// up column 25 and east along row 30 to the crater's ring.
const SEED = 1;
const SPAWN_INTERVAL = 90;
const WAYPOINTS: readonly Point[] = [
  { x: 4.5, y: 35.5 },
  { x: 25.5, y: 35.5 },
  { x: 25.5, y: 30.5 },
  { x: 28.5, y: 30.5 },
];
const R = PATH_CORNER_RADIUS;
type Piece =
  | { readonly kind: 'line'; readonly a: Point; readonly b: Point; readonly length: number }
  /** Quarter arc around `centre`, from polar angle `from` sweeping π/2 in direction `turn` (+1 right, −1 left on screen). */
  | { readonly kind: 'arc'; readonly centre: Point; readonly from: number; readonly turn: 1 | -1; readonly length: number };
const line = (a: Point, b: Point): Piece => ({ kind: 'line', a, b, length: Math.hypot(b.x - a.x, b.y - a.y) });
const arc = (centre: Point, from: number, turn: 1 | -1): Piece => ({ kind: 'arc', centre, from, turn, length: (Math.PI / 2) * R });
// The walked lane written out by hand from R, independent of `samplePath`: each 90° corner is cut
// R tiles before and after its waypoint by a quarter circle of radius R. The first corner turns left, the second right.
const PIECES: readonly Piece[] = [
  line({ x: 4.5, y: 35.5 }, { x: 25.5 - R, y: 35.5 }),
  arc({ x: 25.5 - R, y: 35.5 - R }, Math.PI / 2, -1),
  line({ x: 25.5, y: 35.5 - R }, { x: 25.5, y: 30.5 + R }),
  arc({ x: 25.5 + R, y: 30.5 + R }, Math.PI, 1),
  line({ x: 25.5 + R, y: 30.5 }, { x: 28.5, y: 30.5 }),
];
const HAND_PATH_LENGTH = PIECES.reduce((sum, { length }) => sum + length, 0);
const PATH_LENGTH = pathLength(startLane(createWorld({ seed: SEED })).waypoints);
const TILES_PER_TICK = ENEMY_SPEED / TICK_RATE;
// Moves needed to cover the whole lane; float drift in the sim may cost one more, so leak checks allow +1.
const WALK_TICKS = Math.ceil((PATH_LENGTH * TICK_RATE) / ENEMY_SPEED);

/** `angle` in (−π, π], as `Facing` holds it. */
function wrap(angle: number): number {
  return Math.atan2(Math.sin(angle), Math.cos(angle));
}

function newGame(): World {
  const world = createWorld({ seed: SEED });
  setupGame(world);
  return world;
}

/** A new game with the tower removed, so every grunt walks the whole lane. */
function newGameWithoutTower(): World {
  const world = newGame();
  const towers = [...world.query(Position, Renderable)].filter(([, , { assetId }]) => assetId === 'tower.basic');
  expect(towers).toHaveLength(1);
  for (const [tower] of towers) world.destroy(tower);
  return world;
}

function grunts(world: World): Entity[] {
  return [...world.query(Position, Renderable)]
    .filter(([, , { assetId }]) => assetId === 'enemy.grunt')
    .map(([entity]) => entity);
}

/** Every live enemy, grunt or brute. */
function enemies(world: World): Entity[] {
  return [...world.query(Enemy)].map(([entity]) => entity);
}

function leakEvents(world: World): Extract<GameEvent, { type: 'enemyLeaked' }>[] {
  return selectEvents(world).filter((event): event is Extract<GameEvent, { type: 'enemyLeaked' }> => event.type === 'enemyLeaked');
}

interface Nearest {
  readonly distance: number;
  /** How far along the walked path the nearest point lies. */
  readonly along: number;
  /** Path heading at the nearest point. */
  readonly heading: number;
}

function nearestOnPiece(p: Point, piece: Piece): Omit<Nearest, 'along'> & { readonly offset: number } {
  if (piece.kind === 'line') {
    const { a, b, length } = piece;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy)));
    const distance = Math.hypot(p.x - (a.x + dx * t), p.y - (a.y + dy * t));
    return { distance, offset: t * length, heading: Math.atan2(dy, dx) };
  }
  const { centre, from, turn } = piece;
  const swept = Math.max(0, Math.min(Math.PI / 2, turn * wrap(Math.atan2(p.y - centre.y, p.x - centre.x) - from)));
  const polar = from + turn * swept;
  const distance = Math.hypot(p.x - (centre.x + R * Math.cos(polar)), p.y - (centre.y + R * Math.sin(polar)));
  return { distance, offset: swept * R, heading: wrap(polar + (turn * Math.PI) / 2) };
}

/** Nearest point on the walked path (straight runs and corner arcs) to `p`. */
function nearestOnPath(p: Point): Nearest {
  let best: Nearest = { distance: Infinity, along: 0, heading: 0 };
  let start = 0;
  for (const piece of PIECES) {
    const { distance, offset, heading } = nearestOnPiece(p, piece);
    if (distance < best.distance) best = { distance, along: start + offset, heading };
    start += piece.length;
  }
  return best;
}

/** Distance from `p` to the road's centreline: the polyline through the waypoints, which the tiles follow. */
function distanceToRoadCentreline(p: Point): number {
  return Math.min(
    ...WAYPOINTS.slice(1).map((b, i) => {
      const a = WAYPOINTS[i] ?? b;
      return nearestOnPiece(p, line(a, b)).distance;
    }),
  );
}

describe('path and enemies (#5)', () => {
  it('exposes the west lane as lanes[0], ending on the crater’s ring, and its 30 tiles without duplicates', () => {
    const world = newGame();
    const { waypoints, tiles } = startLane(world);
    expect(waypoints).toEqual(WAYPOINTS);
    const crater = selectMap(world).crater;
    const exit = waypoints.at(-1);
    if (crater === null || exit === undefined) throw new Error('no crater or no exit');
    // On the ring's middle tile on the crater's west side: one tile out from the footprint's edge.
    expect({ dx: exit.x - crater.x, dy: exit.y - crater.y }).toEqual({ dx: -((CRATER_SIZE - 1) / 2 + CRATER_RING), dy: 0 });
    expect(tiles).toHaveLength(30);
    expect(new Set(tiles.map(({ x, y }) => `${x},${y}`)).size).toBe(tiles.length);
    for (const { x, y } of tiles) {
      expect(Number.isInteger(x) && Number.isInteger(y)).toBe(true);
      expect(distanceToRoadCentreline({ x: x + 0.5, y: y + 0.5 })).toBeLessThan(1e-9);
    }
  });

  it('spawns a grunt at the first waypoint on tick 1, then an enemy every 1.5 s until the wave is out, then the next wave after a break', () => {
    const world = newGame();
    step(world);
    const [first] = grunts(world);
    if (first === undefined) throw new Error('no grunt after tick 1');
    expect(world.get(first, Position)).toEqual(WAYPOINTS[0]);

    // The tower kills some along the way, so count every enemy spawned: alive, killed or leaked. Ten spawns cross
    // wave 1's break into wave 2.
    const schedule = firstSpawns(10);
    expect(schedule.at(-1)?.wave).toBe(2);
    const lastTick = schedule.at(-1)?.tick ?? 0;
    for (let tick = 2; tick <= lastTick; tick++) {
      step(world);
      const { kills, leaks } = selectHud(world);
      expect(enemies(world).length + kills + leaks).toBe(spawnedBy(schedule, tick));
    }
    expect(selectHud(world).kills).toBeGreaterThan(0);
  });

  it('walks the lane length worked out by hand from the corner radius', () => {
    // 29 tiles of polyline (21 + 5 + 3, #448); each corner swaps 2R of it for a quarter circle of
    // radius R (#43).
    expect(HAND_PATH_LENGTH).toBeCloseTo(29 - 4 * R + Math.PI * R, 12);
    expect(PATH_LENGTH).toBeCloseTo(HAND_PATH_LENGTH, 9);
  });

  it('walks a grunt along the lane at ENEMY_SPEED, on the road tiles, curving through each corner facing its tangent', () => {
    const world = newGameWithoutTower();
    step(world);
    const [grunt] = grunts(world);
    if (grunt === undefined) throw new Error('no grunt after tick 1');
    const roadTiles = new Set(startLane(world).tiles.map(({ x, y }) => `${x},${y}`));

    const headings: number[] = [];
    let lastAlong = 0;
    for (let i = 0; i < WALK_TICKS - 1; i++) {
      step(world);
      const position = world.get(grunt, Position);
      const facing = world.get(grunt, Facing);
      if (position === undefined || facing === undefined) throw new Error(`grunt gone after ${i + 2} ticks`);
      const { distance, along, heading } = nearestOnPath(position);
      expect(distance).toBeLessThan(1e-9);
      expect(roadTiles.has(`${Math.floor(position.x)},${Math.floor(position.y)}`)).toBe(true);
      // Measured along the path, so a step that enters or leaves an arc must carry its leftover distance onto the next piece.
      expect(along - lastAlong).toBeCloseTo(TILES_PER_TICK, 9);
      expect(facing.angle).toBeCloseTo(heading, 9);
      headings.push(facing.angle);
      lastAlong = along;
    }

    expect(lastAlong).toBeCloseTo((WALK_TICKS - 1) * TILES_PER_TICK, 6);
    // Heading never snaps: it turns only left up to the north leg, then only right, by at most one tick's worth of arc.
    const maxTurnPerTick = TILES_PER_TICK / R + 1e-9;
    const north = headings.indexOf(-Math.PI / 2);
    expect(north).toBeGreaterThan(0);
    for (const [i, angle] of headings.slice(1).entries()) {
      const delta = angle - (headings[i] ?? angle);
      if (i + 1 <= north) expect(delta).toBeLessThanOrEqual(0);
      else expect(delta).toBeGreaterThanOrEqual(0);
      expect(Math.abs(delta)).toBeLessThanOrEqual(maxTurnPerTick);
    }
    expect(headings[0]).toBe(0);
    expect(headings.at(-1)).toBe(0);
    // Each corner turns over about a quarter second: πR/2 tiles at ENEMY_SPEED.
    const cornerTicks = (Math.PI / 2) * R / TILES_PER_TICK;
    for (const corner of [headings.slice(0, north), headings.slice(north)]) {
      const turning = corner.filter((angle) => angle > -Math.PI / 2 && angle < 0).length;
      expect(turning).toBeGreaterThanOrEqual(Math.floor(cornerTicks));
      expect(turning).toBeLessThanOrEqual(Math.ceil(cornerTicks));
    }
  });

  it('removes a grunt that reaches the crater rim, costing one life and counting one leak, once', () => {
    const world = newGameWithoutTower();
    step(world);
    const [grunt] = grunts(world);
    if (grunt === undefined) throw new Error('no grunt after tick 1');

    let leakTick = -1;
    for (let i = 0; i < WALK_TICKS + 10 && leakTick < 0; i++) {
      step(world);
      if (leakEvents(world).length > 0) leakTick = selectHud(world).tick;
    }
    // Spawned on tick 1, moving from tick 2; float drift may cost one extra tick.
    expect(leakTick).toBeGreaterThanOrEqual(1 + WALK_TICKS);
    expect(leakTick).toBeLessThanOrEqual(2 + WALK_TICKS);
    const exit = startLane(world).waypoints.at(-1);
    // At the exit up to float drift: the lane's end is sampled by interpolating its last straight run.
    expect(leakEvents(world)).toEqual([
      {
        type: 'enemyLeaked',
        entity: grunt,
        x: expect.closeTo(exit?.x ?? Infinity, 9),
        y: expect.closeTo(exit?.y ?? Infinity, 9),
        assetId: 'enemy.grunt',
        fill: 1,
        tick: leakTick,
      },
    ]);
    expect(selectHud(world)).toMatchObject({ leaks: 1, kills: 0 });
    expect(selectVolcano(world)).toMatchObject({ fill: 1, threshold: 20, eruptions: 0 });
    expect(world.get(grunt, Position)).toBeUndefined();

    // The next enemy, in the same wave, is 90 ticks behind; nothing else leaks before then.
    for (let i = 0; i < SPAWN_INTERVAL - 1; i++) {
      step(world);
      expect(leakEvents(world)).toEqual([]);
    }
    expect(selectHud(world)).toMatchObject({ leaks: 1 });
    expect(selectVolcano(world)).toMatchObject({ fill: 1, threshold: 20, eruptions: 0 });
  });

  it('without the tower, keeps leaking every enemy of every wave, one at a time, each adding its type’s fill to the volcano, which erupts', () => {
    const world = newGameWithoutTower();
    let events = 0;
    let fillAdded = 0;
    // The thresholds of the eruptions so far, from their events.
    let usedUp = 0;
    // Each enemy's type, kept from the tick before: a leaked enemy is gone by the time its event is read.
    let assets = new Map<Entity, string>();
    for (let i = 0; i < 6_000; i++) {
      step(world);
      for (const { entity } of leakEvents(world)) {
        events += 1;
        const type = Object.values(ENEMY_TYPES).find(({ assetId }) => assetId === assets.get(entity));
        if (type === undefined) throw new Error('leaked an enemy of no known type');
        fillAdded += type.meterFill;
      }
      for (const event of selectEvents(world)) if (event.type === 'volcanoErupted') usedUp += event.threshold;
      assets = new Map([...world.query(Enemy, Renderable)].map(([entity, , { assetId }]) => [entity, assetId]));
      const { fill, threshold } = selectVolcano(world);
      expect(fill).toBe(fillAdded - usedUp);
      expect(fill).toBeLessThan(threshold);
      // Spawns are never closer than 1.5 s, so never more enemies alive than fit on the path at that spacing.
      expect(enemies(world).length).toBeLessThanOrEqual(Math.ceil(WALK_TICKS / SPAWN_INTERVAL) + 1);
      expect(leakEvents(world).length).toBeLessThanOrEqual(1);
    }
    const { leaks } = selectHud(world);
    expect(events).toBe(leaks);
    // Each enemy leaks WALK_TICKS after its spawn, or one later from float drift; 6,000 ticks cross several waves.
    const schedule = spawnSchedule(6_000);
    expect(schedule.at(-1)?.wave).toBeGreaterThan(3);
    expect(leaks).toBeGreaterThanOrEqual(spawnedBy(schedule, 6_000 - 1 - WALK_TICKS));
    expect(leaks).toBeLessThanOrEqual(spawnedBy(schedule, 6_000 - WALK_TICKS));
    expect(selectVolcano(world).eruptions).toBeGreaterThan(0);
  });
});

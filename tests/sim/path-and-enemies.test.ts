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
import { clearAfter, firstSpawns, spawnedBy, spawnSchedule } from './waveSchedule.ts';

// Waypoints from #448: the west lane, the first to open. Defaults from #5: a grunt's leak adds 1 to the volcano's meter (#438). Since #258 brutes come by seeded chance (brutes.test.ts), so checks on every
// enemy count `Enemy`, and grunt-specific ones watch the first enemy, a grunt on seed 1 (its first brute is 3rd).
// Walking and leaking are tested without the tower (#7), which would kill the grunts first. Since #274 enemies come in
// waves: one spawn every 1.5 s within a wave, then a break; spawn counts come from the schedule in waveSchedule.ts.
// The lane is written in world tiles: it spawns in the west region's meadow, runs east and down through the forest pass,
// crosses the field to the start region, kinks round the starting tower and ends on the crater's west ring tile (#448).
const SEED = 1;
const SPAWN_INTERVAL = 90;
const WAYPOINTS: readonly Point[] = [
  [4, 23], [8, 23], [10, 27], [10, 30], [14, 32], [19, 33], [22, 33], [23, 29], [25, 29], [27, 30], [28, 30],
].map(([x = 0, y = 0]) => ({ x: x + 0.5, y: y + 0.5 }));
const R = PATH_CORNER_RADIUS;
type Piece =
  | { readonly kind: 'line'; readonly a: Point; readonly b: Point; readonly length: number }
  /** Arc of radius R around `centre`, from polar angle `from` sweeping `sweep` in direction `turn` (+1 right, −1 left on screen). */
  | { readonly kind: 'arc'; readonly centre: Point; readonly from: number; readonly sweep: number; readonly turn: 1 | -1; readonly length: number };
const line = (a: Point, b: Point): Piece => ({ kind: 'line', a, b, length: Math.hypot(b.x - a.x, b.y - a.y) });
/**
 * The walked lane written out by hand from R, independent of `samplePath`: each corner, turning by θ, is cut R·tan(θ/2)
 * tiles before and after its waypoint by an arc of radius R tangent to both legs. Every leg here is long enough that no
 * cut is clamped (the shortest, 1 tile, loses 0.06 to its corner).
 */
function handPieces(waypoints: readonly Point[]): Piece[] {
  const pieces: Piece[] = [];
  let from = waypoints[0] ?? { x: 0, y: 0 };
  for (let i = 1; i < waypoints.length - 1; i++) {
    const [a, w, b] = [waypoints[i - 1], waypoints[i], waypoints[i + 1]];
    if (a === undefined || w === undefined || b === undefined) throw new Error('bad waypoints');
    const inHeading = Math.atan2(w.y - a.y, w.x - a.x);
    const theta = wrap(Math.atan2(b.y - w.y, b.x - w.x) - inHeading);
    const turn = theta > 0 ? 1 : -1;
    const cut = R * Math.tan(Math.abs(theta) / 2);
    const enter = { x: w.x - Math.cos(inHeading) * cut, y: w.y - Math.sin(inHeading) * cut };
    // The centre is R to the inside of the turn, square to the incoming leg.
    const centre = { x: enter.x - Math.sin(inHeading) * turn * R, y: enter.y + Math.cos(inHeading) * turn * R };
    pieces.push(line(from, enter));
    pieces.push({ kind: 'arc', centre, from: inHeading - (turn * Math.PI) / 2, sweep: Math.abs(theta), turn, length: R * Math.abs(theta) });
    const outHeading = inHeading + theta;
    from = { x: w.x + Math.cos(outHeading) * cut, y: w.y + Math.sin(outHeading) * cut };
  }
  pieces.push(line(from, waypoints.at(-1) ?? from));
  return pieces;
}
const PIECES: readonly Piece[] = handPieces(WAYPOINTS);
const ARCS = PIECES.filter((piece) => piece.kind === 'arc');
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
  const { centre, from, sweep, turn } = piece;
  const swept = Math.max(0, Math.min(sweep, turn * wrap(Math.atan2(p.y - centre.y, p.x - centre.x) - from)));
  const polar = from + turn * swept;
  const distance = Math.hypot(p.x - (centre.x + R * Math.cos(polar)), p.y - (centre.y + R * Math.sin(polar)));
  return { distance, offset: swept * R, heading: wrap(polar + (turn * Math.PI) / 2) };
}

/** Each piece with where it starts and ends along the walked path. */
function spans(pieces: readonly Piece[]): { readonly piece: Piece; readonly start: number; readonly end: number }[] {
  let start = 0;
  return pieces.map((piece) => {
    const span = { piece, start, end: start + piece.length };
    start = span.end;
    return span;
  });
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

/** Whether segment `a`–`b` passes through the inside of tile `(x, y)`, the square [x, x+1] × [y, y+1] (slab clipping). */
function crossesTile(a: Point, b: Point, x: number, y: number): boolean {
  let enter = 0;
  let leave = 1;
  for (const [p, d, lo] of [
    [a.x, b.x - a.x, x],
    [a.y, b.y - a.y, y],
  ] as const) {
    if (d === 0) {
      if (p <= lo || p >= lo + 1) return false;
      continue;
    }
    const [t0, t1] = [(lo - p) / d, (lo + 1 - p) / d].sort((m, n) => m - n);
    enter = Math.max(enter, t0 ?? 0);
    leave = Math.min(leave, t1 ?? 1);
  }
  return leave - enter > 1e-9;
}

/** Whether the road's centreline, the polyline through the waypoints, passes through the inside of tile `(x, y)`. */
function onRoadCentreline(x: number, y: number): boolean {
  return WAYPOINTS.slice(1).some((b, i) => crossesTile(WAYPOINTS[i] ?? b, b, x, y));
}

describe('path and enemies (#5)', () => {
  it('exposes the west lane as lanes[0], ending on the crater’s ring, and its 39 tiles without duplicates', () => {
    const world = newGame();
    const { waypoints, tiles } = startLane(world);
    expect(waypoints).toEqual(WAYPOINTS);
    const crater = selectMap(world).crater;
    const exit = waypoints.at(-1);
    if (crater === null || exit === undefined) throw new Error('no crater or no exit');
    // On the ring's middle tile on the crater's west side: one tile out from the footprint's edge.
    expect({ dx: exit.x - crater.x, dy: exit.y - crater.y }).toEqual({ dx: -((CRATER_SIZE - 1) / 2 + CRATER_RING), dy: 0 });
    expect(tiles).toHaveLength(39);
    expect(new Set(tiles.map(({ x, y }) => `${x},${y}`)).size).toBe(tiles.length);
    for (const { x, y } of tiles) {
      expect(Number.isInteger(x) && Number.isInteger(y)).toBe(true);
      expect(onRoadCentreline(x, y)).toBe(true);
    }
  });

  it('spawns a grunt at the first waypoint on tick 1, then an enemy every 1.5 s until the wave is out, then the next wave after a break', () => {
    const world = newGame();
    step(world);
    const [first] = grunts(world);
    if (first === undefined) throw new Error('no grunt after tick 1');
    expect(world.get(first, Position)).toEqual(WAYPOINTS[0]);

    // The tower kills some along the way, so count every enemy spawned: alive, killed or leaked. Ten spawns cross
    // wave 1's break into wave 2, which starts a break after wave 1's field is clear.
    const alive = [enemies(world).length];
    const counted = [1];
    while (selectHud(world).wave < 2 || counted.at(-1) !== 10) {
      step(world);
      const { kills, leaks } = selectHud(world);
      alive.push(enemies(world).length);
      counted.push(enemies(world).length + kills + leaks);
    }
    const schedule = firstSpawns(10, clearAfter(alive), alive.length);
    expect(schedule.at(-1)?.wave).toBe(2);
    expect(counted).toEqual(counted.map((_, i) => spawnedBy(schedule, i + 1)));
    expect(selectHud(world).kills).toBeGreaterThan(0);
  });

  it('walks the lane length worked out by hand from the corner radius', () => {
    // 13 + 5√5 + √26 + √17 tiles of polyline (#448): five straight legs of 4, 3, 3, 2 and 1, two legs of √20, one of √5,
    // one of √26 and one of √17. Each corner turning by θ swaps 2R·tan(θ/2) of it for an arc of R·θ (#43).
    const polyline = 13 + 5 * Math.sqrt(5) + Math.sqrt(26) + Math.sqrt(17);
    const saved = ARCS.reduce((sum, { sweep }) => sum + 2 * R * Math.tan(sweep / 2) - R * sweep, 0);
    expect(ARCS).toHaveLength(WAYPOINTS.length - 2);
    expect(HAND_PATH_LENGTH).toBeCloseTo(polyline - saved, 12);
    expect(PATH_LENGTH).toBeCloseTo(HAND_PATH_LENGTH, 9);
  });

  it('walks a grunt along the lane at ENEMY_SPEED, on the road tiles, curving through each corner facing its tangent', () => {
    const world = newGameWithoutTower();
    step(world);
    const [grunt] = grunts(world);
    if (grunt === undefined) throw new Error('no grunt after tick 1');
    const roadTiles = new Set(startLane(world).tiles.map(({ x, y }) => `${x},${y}`));

    const headings: number[] = [];
    const alongs: number[] = [];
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
      alongs.push(along);
      lastAlong = along;
    }

    expect(lastAlong).toBeCloseTo((WALK_TICKS - 1) * TILES_PER_TICK, 6);
    // Heading never snaps: it turns only while the grunt is on a corner's arc, only the way that corner turns, and by at
    // most one tick's worth of arc.
    const maxTurnPerTick = TILES_PER_TICK / R + 1e-9;
    const arcSpans = spans(PIECES).filter(({ piece }) => piece.kind === 'arc');
    for (const [i, angle] of headings.slice(1).entries()) {
      const delta = wrap(angle - (headings[i] ?? angle));
      const [before, after] = [alongs[i] ?? 0, alongs[i + 1] ?? 0];
      const touched = arcSpans.filter(({ start, end }) => start < after && end > before);
      expect(touched.length).toBeLessThanOrEqual(1);
      const [corner] = touched;
      if (corner?.piece.kind !== 'arc') expect(delta).toBe(0);
      else expect(Math.sign(delta)).toBe(corner.piece.turn);
      expect(Math.abs(delta)).toBeLessThanOrEqual(maxTurnPerTick);
    }
    expect(headings[0]).toBe(0);
    expect(headings.at(-1)).toBe(0);
    // Each corner turns over its arc's length at ENEMY_SPEED: R·θ tiles.
    for (const { start, end } of arcSpans) {
      const turning = alongs.filter((along) => along > start + 1e-9 && along < end - 1e-9).length;
      expect(turning).toBeGreaterThanOrEqual(Math.floor((end - start) / TILES_PER_TICK));
      expect(turning).toBeLessThanOrEqual(Math.ceil((end - start) / TILES_PER_TICK));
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
    const alive: number[] = [];
    for (let i = 0; i < 9_000; i++) {
      step(world);
      alive.push(enemies(world).length);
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
    // Each enemy leaks WALK_TICKS after its spawn, or one later from float drift; 9,000 ticks cross several waves.
    const schedule = spawnSchedule(9_000, clearAfter(alive));
    expect(schedule.at(-1)?.wave).toBeGreaterThan(3);
    expect(leaks).toBeGreaterThanOrEqual(spawnedBy(schedule, 9_000 - 1 - WALK_TICKS));
    expect(leaks).toBeLessThanOrEqual(spawnedBy(schedule, 9_000 - WALK_TICKS));
    expect(selectVolcano(world).eruptions).toBeGreaterThan(0);
  });
});

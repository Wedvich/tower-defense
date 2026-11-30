import { describe, expect, it } from 'vitest';
import {
  createWorld,
  Facing,
  Position,
  Renderable,
  selectEvents,
  selectHud,
  selectPath,
  setupGame,
  step,
  type Entity,
  type GameEvent,
  type World,
} from '../../src/sim/index.ts';
import { ENEMY_SPEED, TICK_RATE } from '../../src/sim/config.ts';

// Defaults from issue #5: one spawn every 1.5 s, 20 lives, 1 life per leak.
// Walking and leaking are tested without the tower (#7), which would kill the grunts first.
const SEED = 1;
const SPAWN_INTERVAL = 90;
const WAYPOINTS = [
  { x: 0, y: 2.5 },
  { x: 12.5, y: 2.5 },
  { x: 12.5, y: 9.5 },
  { x: 0, y: 9.5 },
];
const SEGMENTS = WAYPOINTS.slice(1).flatMap((b, i) => {
  const a = WAYPOINTS[i];
  return a === undefined ? [] : [{ a, b, length: Math.hypot(b.x - a.x, b.y - a.y) }];
});
const PATH_LENGTH = SEGMENTS.reduce((sum, { length }) => sum + length, 0);
const TILES_PER_TICK = ENEMY_SPEED / TICK_RATE;
// Moves needed to cover the whole U; float drift in the sim may cost one more, so leak checks allow +1.
const WALK_TICKS = Math.ceil((PATH_LENGTH * TICK_RATE) / ENEMY_SPEED);

function newGame(): World {
  const world = createWorld({ seed: SEED });
  setupGame(world);
  return world;
}

/** A new game with the tower removed, so every grunt walks the whole U. */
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

function leakEvents(world: World): GameEvent[] {
  return selectEvents(world).filter((event) => event.type === 'enemyLeaked');
}

/** Nearest point on the polyline to `p`: how far `p` is from it, and how far along the path that point lies. */
function nearestOnPath(p: { x: number; y: number }): { distance: number; along: number } {
  let best = { distance: Infinity, along: 0 };
  let start = 0;
  for (const { a, b, length } of SEGMENTS) {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy)));
    const distance = Math.hypot(p.x - (a.x + dx * t), p.y - (a.y + dy * t));
    if (distance < best.distance) best = { distance, along: start + t * length };
    start += length;
  }
  return best;
}

function distanceToPath(p: { x: number; y: number }): number {
  return nearestOnPath(p).distance;
}

describe('path and enemies (#5)', () => {
  it('exposes the west-opening U and its 32 tiles without duplicates', () => {
    const { waypoints, tiles } = selectPath(newGame());
    expect(waypoints).toEqual(WAYPOINTS);
    expect(tiles).toHaveLength(32);
    expect(new Set(tiles.map(({ x, y }) => `${x},${y}`)).size).toBe(tiles.length);
    for (const { x, y } of tiles) {
      expect(Number.isInteger(x) && Number.isInteger(y)).toBe(true);
      expect(distanceToPath({ x: x + 0.5, y: y + 0.5 })).toBeLessThan(1e-9);
    }
  });

  it('spawns a grunt at the first waypoint on tick 1, then one every 1.5 s', () => {
    const world = newGame();
    step(world);
    const [first] = grunts(world);
    if (first === undefined) throw new Error('no grunt after tick 1');
    expect(world.get(first, Position)).toEqual({ x: 0, y: 2.5 });

    // The tower kills some along the way, so count every grunt spawned: alive, killed or leaked.
    for (let tick = 2; tick <= 1 + SPAWN_INTERVAL * 10; tick++) {
      step(world);
      const { kills, leaks } = selectHud(world);
      expect(grunts(world).length + kills + leaks).toBe(1 + Math.floor((tick - 1) / SPAWN_INTERVAL));
    }
    expect(selectHud(world).kills).toBeGreaterThan(0);
  });

  it('walks a grunt along the U at ENEMY_SPEED, staying on the path round both corners, facing its segment', () => {
    const world = newGameWithoutTower();
    step(world);
    const [grunt] = grunts(world);
    if (grunt === undefined) throw new Error('no grunt after tick 1');

    const headings: number[] = [];
    let lastAlong = 0;
    for (let i = 0; i < WALK_TICKS - 1; i++) {
      step(world);
      const position = world.get(grunt, Position);
      const facing = world.get(grunt, Facing);
      if (position === undefined || facing === undefined) throw new Error(`grunt gone after ${i + 2} ticks`);
      const { distance, along } = nearestOnPath(position);
      expect(distance).toBeLessThan(1e-9);
      // Measured along the path, so a step that rounds a corner must carry its leftover distance onto the next segment.
      expect(along - lastAlong).toBeCloseTo(TILES_PER_TICK, 9);
      if (headings.at(-1) !== facing.angle) headings.push(facing.angle);
      lastAlong = along;
    }

    expect(lastAlong).toBeCloseTo((WALK_TICKS - 1) * TILES_PER_TICK, 6);
    expect(headings).toEqual([0, Math.PI / 2, Math.PI]);
  });

  it('removes a grunt that reaches the west exit, costing one life and counting one leak, once', () => {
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
    expect(leakEvents(world)).toEqual([{ type: 'enemyLeaked', entity: grunt, tick: leakTick }]);
    expect(selectHud(world)).toMatchObject({ lives: 19, leaks: 1, kills: 0 });
    expect(world.get(grunt, Position)).toBeUndefined();

    // The next grunt is 90 ticks behind; nothing else leaks before then.
    for (let i = 0; i < SPAWN_INTERVAL - 1; i++) {
      step(world);
      expect(leakEvents(world)).toEqual([]);
    }
    expect(selectHud(world)).toMatchObject({ lives: 19, leaks: 1 });
  });

  it('without the tower, keeps leaking one grunt every 1.5 s, forever, with lives going below zero', () => {
    const world = newGameWithoutTower();
    let events = 0;
    for (let i = 0; i < 6_000; i++) {
      step(world);
      events += leakEvents(world).length;
      const { lives, leaks } = selectHud(world);
      expect(lives).toBe(20 - leaks);
      // A steady stream: never more grunts alive than fit on the path.
      expect(grunts(world).length).toBeLessThanOrEqual(Math.ceil(WALK_TICKS / SPAWN_INTERVAL) + 1);
    }
    const { leaks, lives } = selectHud(world);
    expect(events).toBe(leaks);
    // Leaks start on tick 1 + WALK_TICKS, or one later from float drift, then one every 90 ticks.
    expect(leaks).toBe(Math.floor((6_000 - 1 - WALK_TICKS) / SPAWN_INTERVAL) + 1);
    expect(lives).toBeLessThan(0);
  });
});

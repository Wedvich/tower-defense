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

// Defaults from issue #5: one spawn every 1.5 s, 1.5 tiles/s, 20 lives, 1 life per leak.
// The U is 12.5 + 7 + 12.5 = 32 tiles long, so a walk takes 32 / 1.5 s = 1280 ticks.
// Walking and leaking are tested without the tower (#7), which would kill the grunts first.
const SEED = 1;
const SPAWN_INTERVAL = 90;
const WALK_TICKS = 1280;
const WAYPOINTS = [
  { x: 0, y: 2.5 },
  { x: 12.5, y: 2.5 },
  { x: 12.5, y: 9.5 },
  { x: 0, y: 9.5 },
];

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

/** Distance from `p` to the nearest point on the polyline. */
function distanceToPath(p: { x: number; y: number }): number {
  let best = Infinity;
  for (let i = 1; i < WAYPOINTS.length; i++) {
    const a = WAYPOINTS[i - 1];
    const b = WAYPOINTS[i];
    if (a === undefined || b === undefined) continue;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy)));
    best = Math.min(best, Math.hypot(p.x - (a.x + dx * t), p.y - (a.y + dy * t)));
  }
  return best;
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

  it('walks a grunt along the U at 1.5 tiles/s, through both corners exactly, facing its segment', () => {
    const world = newGameWithoutTower();
    step(world);
    const [grunt] = grunts(world);
    if (grunt === undefined) throw new Error('no grunt after tick 1');

    const corners: { x: number; y: number }[] = [];
    const headings: number[] = [];
    let last = { x: 0, y: 2.5 };
    for (let i = 0; i < WALK_TICKS - 1; i++) {
      step(world);
      const position = world.get(grunt, Position);
      const facing = world.get(grunt, Facing);
      if (position === undefined || facing === undefined) throw new Error(`grunt gone after ${i + 2} ticks`);
      expect(distanceToPath(position)).toBeLessThan(1e-9);
      expect(Math.hypot(position.x - last.x, position.y - last.y)).toBeCloseTo(1.5 / 60, 9);
      if (headings.at(-1) !== facing.angle) headings.push(facing.angle);
      for (const corner of WAYPOINTS.slice(1, 3)) {
        if (Math.abs(position.x - corner.x) < 1e-9 && Math.abs(position.y - corner.y) < 1e-9) corners.push(corner);
      }
      last = { x: position.x, y: position.y };
    }

    expect(corners).toEqual(WAYPOINTS.slice(1, 3));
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
    // Leaks start around tick 1281, then one every 90 ticks.
    expect(leaks).toBe(Math.floor((6_000 - 1 - WALK_TICKS) / SPAWN_INTERVAL) + 1);
    expect(lives).toBeLessThan(0);
  });
});

import { beforeAll, describe, expect, it } from 'vitest';
import { Projectile, Tower } from '../../src/sim/components.ts';
import { PROJECTILE_HIT_RADIUS, TOWER_TURN_RATE } from '../../src/sim/config.ts';
import {
  createWorld,
  Facing,
  Position,
  PreviousFacing,
  selectEvents,
  setupGame,
  step,
  type Entity,
  type Point,
  type World,
} from '../../src/sim/index.ts';

// Acceptance criteria from #109 (bug #104), seed 1, over 10 minutes of game time. Everything is observed from outside
// the sim: where each bolt starts, flies and lands, where its target is, and which hits land.
const SEED = 1;
const TEN_MINUTES = 36_000;
// Float error in positions and angles, far below a visible difference.
const EPSILON = 1e-9;

// Seed 1's own tower covers only the two long legs of the U, far from the corners, and never wastes a shot. This
// layout replaces it with what it lacks. The corner towers reach only their corner and deal 1 damage, so grunts walk
// round the corner under fire; their interval doesn't divide the spawn interval, so they fire at every point of the
// turn over the run. The exit tower reaches only the last 1.4 tiles of the path but stands 4 tiles from it, so its
// second shot at a grunt lands after the grunt leaked.
type Layout = { at: Point; range: number; damage: number; fireIntervalTicks: number };
const CORNERS_AND_EXIT: readonly Layout[] = [
  { at: { x: 11.5, y: 3.5 }, range: 1.5, damage: 1, fireIntervalTicks: 31 },
  { at: { x: 11.5, y: 9.5 }, range: 1.5, damage: 1, fireIntervalTicks: 31 },
  { at: { x: 0.5, y: 6.5 }, range: 4.1, damage: 1, fireIntervalTicks: 31 },
];

type Shot = {
  bolt: Entity;
  firedTick: number;
  from: Point;
  land: Point;
  facing: number;
  /** Where the target stood on the fire tick; null if another bolt killed it that tick. */
  targetAtFire: Point | null;
  /** Largest distance of the bolt from its straight line, seen from above, over its flight. */
  offLine: number;
  /** Whether its Facing or landing point ever changed after the fire tick. */
  courseChanged: boolean;
  landedTick: number;
  /** Whether the target was still in the world when the landing tick began. */
  targetAliveAtLanding: boolean;
  /** Positions of the landing tick's `enemyHit` events on the target. */
  hitsAtLanding: Point[];
};

type Flight = Omit<Shot, 'landedTick' | 'targetAliveAtLanding' | 'hitsAtLanding'> & { target: Entity };

function distanceToLine(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length = Math.hypot(dx, dy);
  if (length === 0) return Math.hypot(p.x - a.x, p.y - a.y);
  return Math.abs((p.x - a.x) * dy - (p.y - a.y) * dx) / length;
}

function addTower(world: World, { at, range, damage, fireIntervalTicks }: Layout): void {
  const tower = world.create();
  world.add(tower, Tower, {
    range,
    damage,
    fireIntervalTicks,
    turnRadiansPerSecond: TOWER_TURN_RATE,
    nextFireTick: 0,
    target: null,
    aim: null,
  });
  world.add(tower, Position, { x: at.x, y: at.y });
  world.add(tower, Facing, { angle: 0 });
  world.add(tower, PreviousFacing, { angle: 0 });
}

/** Plays seed 1 for ten minutes, with `layout` in place of the default tower if given, and returns every shot that landed. */
function play(layout?: readonly Layout[]): Shot[] {
  const world = createWorld({ seed: SEED });
  setupGame(world);
  if (layout !== undefined) {
    for (const [tower] of [...world.query(Tower)]) world.destroy(tower);
    for (const tower of layout) addTower(world, tower);
  }
  const flights = new Map<Entity, Flight>();
  const landed: Shot[] = [];

  for (let tick = 1; tick <= TEN_MINUTES; tick++) {
    const aliveBefore = new Set([...flights.values()].map(({ target }) => target).filter((t) => world.exists(t)));
    step(world);
    const hits = selectEvents(world).filter((event) => event.type === 'enemyHit');

    const flying = new Set<Entity>();
    for (const [bolt, projectile, position, facing] of world.query(Projectile, Position, Facing)) {
      flying.add(bolt);
      const flight = flights.get(bolt);
      if (flight === undefined) {
        const target = world.get(projectile.target, Position);
        flights.set(bolt, {
          bolt,
          target: projectile.target,
          firedTick: tick,
          from: { x: position.x, y: position.y },
          land: { x: projectile.landX, y: projectile.landY },
          facing: facing.angle,
          targetAtFire: target === undefined ? null : { x: target.x, y: target.y },
          offLine: 0,
          courseChanged: false,
        });
        continue;
      }
      flight.offLine = Math.max(flight.offLine, distanceToLine(position, flight.from, flight.land));
      const moved = projectile.landX !== flight.land.x || projectile.landY !== flight.land.y;
      if (moved || facing.angle !== flight.facing) flight.courseChanged = true;
    }

    for (const [bolt, flight] of flights) {
      if (flying.has(bolt)) continue;
      flights.delete(bolt);
      landed.push({
        ...flight,
        landedTick: tick,
        targetAliveAtLanding: aliveBefore.has(flight.target),
        hitsAtLanding: hits.filter((hit) => hit.entity === flight.target).map(({ x, y }) => ({ x, y })),
      });
    }
  }
  return landed;
}

function label(shot: Shot): string {
  return `bolt ${shot.bolt}, fired tick ${shot.firedTick}, landed tick ${shot.landedTick}`;
}

function expectStraight(shots: readonly Shot[]): void {
  for (const shot of shots) {
    expect(shot.offLine, label(shot)).toBeLessThan(EPSILON);
    expect(shot.courseChanged, label(shot)).toBe(false);
    const heading = Math.atan2(shot.land.y - shot.from.y, shot.land.x - shot.from.x);
    expect(shot.facing, label(shot)).toBeCloseTo(heading, 9);
  }
}

function expectHitAtLanding(shots: readonly Shot[]): void {
  for (const shot of shots) {
    // A second bolt landing in the tick the first one kills the target is ignored by damage, so any hit counts.
    expect(shot.hitsAtLanding.length, label(shot)).toBeGreaterThan(0);
    for (const hit of shot.hitsAtLanding) {
      expect(Math.hypot(hit.x - shot.land.x, hit.y - shot.land.y), label(shot)).toBeLessThanOrEqual(PROJECTILE_HIT_RADIUS);
    }
  }
}

describe('ballistic leading shots (#109)', () => {
  let game: Shot[] = [];
  let withCornerTowers: Shot[] = [];
  beforeAll(() => {
    game = play();
    withCornerTowers = play(CORNERS_AND_EXIT);
  });

  it('flies every bolt straight, seen from above, to a landing point fixed at the fire tick', () => {
    expect(game.length).toBeGreaterThan(500);
    expectStraight(game);
    expectStraight(withCornerTowers);
  });

  it('hits every target still alive when its shot lands, within PROJECTILE_HIT_RADIUS of the landing point', () => {
    const live = game.filter((shot) => shot.targetAliveAtLanding);
    expect(live.length).toBeGreaterThan(500);
    expectHitAtLanding(live);
    expectHitAtLanding(withCornerTowers.filter((shot) => shot.targetAliveAtLanding));
  });

  it('leads exactly around the corners of the U: a target that turns a corner in flight is still hit', () => {
    // The legs are axis-aligned, so a target that stayed on one leg shares an x or a y with where the shot lands.
    const turned = withCornerTowers.filter(
      ({ targetAliveAtLanding, targetAtFire, land }) =>
        targetAliveAtLanding &&
        targetAtFire !== null &&
        Math.abs(targetAtFire.x - land.x) > EPSILON &&
        Math.abs(targetAtFire.y - land.y) > EPSILON,
    );
    // Without such shots this test checks nothing; both corners should supply some.
    expect(new Set(turned.map(({ land }) => land.y < 6.5))).toEqual(new Set([true, false]));
    expectHitAtLanding(turned);
  });

  it('does nothing when its target died or leaked in flight', () => {
    const orphaned = withCornerTowers.filter((shot) => !shot.targetAliveAtLanding);
    expect(orphaned.length).toBeGreaterThan(0);
    for (const shot of orphaned) expect(shot.hitsAtLanding, label(shot)).toEqual([]);
  });
});

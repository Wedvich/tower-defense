import { beforeAll, describe, expect, it } from 'vitest';
import { Projectile, Tower } from '../../src/sim/components.ts';
import { TOWER_TURN_RATE } from '../../src/sim/config.ts';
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
import { field, startLane } from './startMap.ts';
import { LONG_TEST_TIMEOUT_MS } from '../support/timeouts.ts';

// Acceptance criteria from #109 (bug #104), seed 1, over 20 minutes of game time, updated for hits on the body's
// surface (#267, #269): a bolt now ends where it first touches its target's body, on its way to the landing point.
// Everything is observed from outside the sim: where each bolt starts, flies and ends, where its target is, and which
// hits land. `contact-hits.test.ts` checks that each hit lies on the target's body circle.
const SEED = 1;
const TWENTY_MINUTES = 72_000;
// Float error in positions and angles, far below a visible difference.
const EPSILON = 1e-9;

// Seed 1's own tower stands inside the west lane's kink, in reach of both its turns, and kills most there.
// This layout replaces it with towers that isolate each case. The corner towers stand inside their corner, reach only
// it and deal 1 damage, so grunts walk round the corner under fire; their interval doesn't divide the spawn interval,
// so they fire at every point of the turn over the run. The exit tower reaches only the last 0.9 tiles of the lane,
// ending on the crater's ring, but stands 4 tiles from its end, so its second shot at a grunt lands after the grunt
// leaked. `at` is a start-region point (#448): the kink's corners, a 76° left turn then a 76° right one, are at
// (2.5, 13.5) and (3.5, 9.5), the exit at (8.5, 10.5).
type Layout = { at: Point; range: number; damage: number; fireIntervalTicks: number };
const CORNERS_AND_EXIT: readonly Layout[] = [
  { at: { x: 1.5, y: 12.5 }, range: 1.5, damage: 1, fireIntervalTicks: 31 },
  { at: { x: 4.5, y: 10.5 }, range: 1.5, damage: 1, fireIntervalTicks: 31 },
  { at: { x: 8.5, y: 6.5 }, range: 4.1, damage: 1, fireIntervalTicks: 31 },
];

type Shot = {
  bolt: Entity;
  firedTick: number;
  /** The tower's position on the fire tick: the start of the bolt's line. */
  launch: Point;
  from: Point;
  land: Point;
  facing: number;
  /** Where the target stood on the fire tick; null if another bolt killed it that tick. */
  targetAtFire: Point | null;
  /** Largest distance of the bolt from its straight line, seen from above, over its flight. */
  offLine: number;
  /** Whether its Facing or landing point ever changed after the fire tick. */
  courseChanged: boolean;
  /** The tick the bolt disappeared on, by contact or at its landing point. */
  endedTick: number;
  /** Whether the target was still in the world when the bolt's last tick began. */
  targetAliveAtEnd: boolean;
  /** Positions of the last tick's `enemyHit` events on the target, from any bolt. */
  hitsAtEnd: Point[];
  /** Whether the bolt emitted `projectileMissed`. */
  missed: boolean;
};

type Flight = Omit<Shot, 'endedTick' | 'targetAliveAtEnd' | 'hitsAtEnd' | 'missed'> & { target: Entity };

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
    tier: 'basic',
    range,
    damage,
    onHit: null,
    fireIntervalTicks,
    targeting: 'furthest',
    projectileAssetId: 'projectile.bolt',
    turnRadiansPerSecond: TOWER_TURN_RATE,
    nextFireTick: 0,
    target: null,
    aim: null,
  });
  world.add(tower, Position, { x: at.x, y: at.y });
  world.add(tower, Facing, { angle: 0 });
  world.add(tower, PreviousFacing, { angle: 0 });
}

/** Whether `p` lies on the segment from `a` to `b`, within float error. */
function onSegment(p: Point, a: Point, b: Point): boolean {
  const length = Math.hypot(b.x - a.x, b.y - a.y);
  const along = ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / length;
  return distanceToLine(p, a, b) < EPSILON && along >= -EPSILON && along <= length + EPSILON;
}

/** Plays seed 1 for twenty minutes, with `layout` in place of the default tower if given, and returns every shot that ended. */
function play(layout?: readonly Layout[]): Shot[] {
  const world = createWorld({ seed: SEED });
  setupGame(world);
  if (layout !== undefined) {
    for (const [tower] of [...world.query(Tower)]) world.destroy(tower);
    for (const tower of layout) addTower(world, { ...tower, at: field(world, tower.at) });
  }
  const flights = new Map<Entity, Flight>();
  const landed: Shot[] = [];

  for (let tick = 1; tick <= TWENTY_MINUTES; tick++) {
    const aliveBefore = new Set([...flights.values()].map(({ target }) => target).filter((t) => world.exists(t)));
    step(world);
    const events = selectEvents(world);
    const hits = events.filter((event) => event.type === 'enemyHit');
    const missed = new Set(events.filter((event) => event.type === 'projectileMissed').map(({ entity }) => entity));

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
          launch: { x: projectile.launchX, y: projectile.launchY },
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
        endedTick: tick,
        targetAliveAtEnd: aliveBefore.has(flight.target),
        hitsAtEnd: hits.filter((hit) => hit.entity === flight.target).map(({ x, y }) => ({ x, y })),
        missed: missed.has(bolt),
      });
    }
  }
  return landed;
}

function label(shot: Shot): string {
  return `bolt ${shot.bolt}, fired tick ${shot.firedTick}, ended tick ${shot.endedTick}`;
}

function expectStraight(shots: readonly Shot[]): void {
  for (const shot of shots) {
    expect(shot.offLine, label(shot)).toBeLessThan(EPSILON);
    expect(shot.courseChanged, label(shot)).toBe(false);
    const heading = Math.atan2(shot.land.y - shot.from.y, shot.land.x - shot.from.x);
    expect(shot.facing, label(shot)).toBeCloseTo(heading, 9);
  }
}

/** Each bolt ended in a hit on its target, somewhere on its line between the tower and the landing point. */
function expectHitOnPath(shots: readonly Shot[]): void {
  for (const shot of shots) {
    expect(shot.missed, label(shot)).toBe(false);
    // Other bolts may hit the same target in the same tick; one of the hits is this bolt's, on its own line.
    expect(
      shot.hitsAtEnd.some((hit) => onSegment(hit, shot.launch, shot.land)),
      label(shot),
    ).toBe(true);
  }
}

describe('ballistic leading shots (#109)', () => {
  let game: Shot[] = [];
  let withCornerTowers: Shot[] = [];
  // One world per hook, so each gets the whole timeout. Stepping is nearly all the cost, and the tests need every tick.
  beforeAll(() => {
    game = play();
  }, LONG_TEST_TIMEOUT_MS);
  beforeAll(() => {
    withCornerTowers = play(CORNERS_AND_EXIT);
  }, LONG_TEST_TIMEOUT_MS);

  it('flies every bolt straight, seen from above, to a landing point fixed at the fire tick', () => {
    expect(game.length).toBeGreaterThan(500);
    expectStraight(game);
    expectStraight(withCornerTowers);
  });

  it('hits every target still alive at the end of its shot, on the line between the tower and the landing point', () => {
    const live = game.filter((shot) => shot.targetAliveAtEnd);
    // Enough shots for the check to mean something: 498 on seed 1 on the lanes to the crater (#448), from over 500 before.
    expect(live.length).toBeGreaterThan(450);
    expectHitOnPath(live);
    expectHitOnPath(withCornerTowers.filter((shot) => shot.targetAliveAtEnd));
  });

  it('leads exactly around the corners of the lane: a target that turns a corner in flight is still hit', () => {
    // A target that stayed on one straight leg was, at the fire tick, on the same leg as where the shot lands.
    const { waypoints } = startLane(createWorld({ seed: SEED }));
    const legs = waypoints.slice(1).map((b, i) => [waypoints[i] ?? b, b] as const);
    const turned = withCornerTowers.filter(
      ({ targetAliveAtEnd, targetAtFire, land }) =>
        targetAliveAtEnd &&
        targetAtFire !== null &&
        !legs.some(([a, b]) => onSegment(targetAtFire, a, b) && onSegment(land, a, b)),
    );
    // Without such shots this test checks nothing; both corners should supply some. Between them, the lane climbs
    // through start-region row 11.
    const middle = field(createWorld({ seed: SEED }), { x: 0, y: 11.5 }).y;
    expect(new Set(turned.map(({ land }) => land.y < middle))).toEqual(new Set([true, false]));
    expectHitOnPath(turned);
  });

  it('flies on and misses at its landing point when its target died or leaked in flight', () => {
    const orphaned = withCornerTowers.filter((shot) => !shot.targetAliveAtEnd);
    expect(orphaned.length).toBeGreaterThan(0);
    for (const shot of orphaned) {
      expect(shot.hitsAtEnd, label(shot)).toEqual([]);
      expect(shot.missed, label(shot)).toBe(true);
    }
  });
});

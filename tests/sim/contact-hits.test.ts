import { beforeAll, describe, expect, it } from 'vitest';
import { Enemy } from '../../src/sim/components.ts';
import { DT, ENEMY_TYPES, type EnemyTypeName } from '../../src/sim/config.ts';
import { boltHeight } from '../../src/sim/utils/launch.ts';
import {
  createWorld,
  enqueueCommand,
  Position,
  Projectile,
  selectEvents,
  setupGame,
  step,
  type Entity,
  type Point,
  type ProjectileData,
} from '../../src/sim/index.ts';
import { field, unlockAll } from './startMap.ts';
import { LONG_TEST_TIMEOUT_MS } from '../support/timeouts.ts';

// Hits on the body's surface (#267, #269), seed 1, twenty minutes of the real game: the default tower plus the second
// tower `brutes.test.ts` uses, so plenty of brutes are shot too. A bolt ends where its swept step first touches its
// target's body circle, `ENEMY_TYPES[type].hitRadius` around the target's position that tick. Every region is unlocked,
// so the towers shoot into the west region as they did before the fog (#455), and the counts below still hold.
const SEED = 1;
const TWENTY_MINUTES = 72_000;
const SECOND_TOWER = { x: 1, y: 17 };
// Float error in positions, far below a visible difference.
const EPSILON = 1e-9;

type Hit = {
  bolt: Entity;
  tick: number;
  type: EnemyTypeName;
  at: Point;
  height: number;
  /** The target's position in the hit tick. */
  centre: Point;
  /** Where the bolt was at the start of the hit tick. */
  from: Point;
  projectile: ProjectileData;
};

type Run = {
  hits: Hit[];
  /** Bolts that ended without a miss and without an `enemyHit` on their target along their line. */
  unmatched: string[];
  /** Bolts still alive after a step with their live target's centre within its body radius. */
  inside: string[];
};

function onSegment(p: Point, a: Point, b: Point): boolean {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length = Math.hypot(dx, dy);
  const off = Math.abs((p.x - a.x) * dy - (p.y - a.y) * dx) / length;
  const along = ((p.x - a.x) * dx + (p.y - a.y) * dy) / length;
  return off < EPSILON && along >= -EPSILON && along <= length + EPSILON;
}

function play(): Run {
  const world = createWorld({ seed: SEED });
  setupGame(world);
  unlockAll(world);
  enqueueCommand(world, { type: 'placeTower', ...field(world, SECOND_TOWER) });
  const bolts = new Map<Entity, { projectile: ProjectileData; from: Point }>();
  const types = new Map<Entity, EnemyTypeName>();
  const run: Run = { hits: [], unmatched: [], inside: [] };

  for (let tick = 1; tick <= TWENTY_MINUTES; tick++) {
    step(world);
    const events = selectEvents(world);
    const missed = new Set(events.filter((event) => event.type === 'projectileMissed').map(({ entity }) => entity));
    // Where each enemy that died or leaked this tick stood: it is gone after the step.
    const goneAt = new Map(
      events.flatMap((event) => (event.type === 'enemyKilled' || event.type === 'enemyLeaked' ? [[event.entity, { x: event.x, y: event.y }] as const] : [])),
    );
    const hits = events.filter((event) => event.type === 'enemyHit');
    for (const [enemy, { type }] of world.query(Enemy)) types.set(enemy, type);

    for (const [bolt, { projectile, from }] of bolts) {
      if (world.exists(bolt) || missed.has(bolt)) continue;
      const launch = { x: projectile.launchX, y: projectile.launchY };
      const land = { x: projectile.landX, y: projectile.landY };
      const hit = hits.find((event) => event.entity === projectile.target && onSegment(event, launch, land));
      const type = types.get(projectile.target);
      // An enemy killed or leaked this tick is gone; it died or left where it stood when hit.
      const centre = world.get(projectile.target, Position) ?? goneAt.get(projectile.target);
      if (hit === undefined || type === undefined || centre === undefined) {
        run.unmatched.push(`bolt ${bolt} at enemy ${projectile.target}, tick ${tick}`);
        continue;
      }
      run.hits.push({ bolt, tick, type, at: { x: hit.x, y: hit.y }, height: hit.height, centre: { x: centre.x, y: centre.y }, from, projectile });
    }

    bolts.clear();
    for (const [bolt, projectile, position] of world.query(Projectile, Position)) {
      bolts.set(bolt, { projectile: { ...projectile }, from: { x: position.x, y: position.y } });
      const target = world.get(projectile.target, Position);
      const type = types.get(projectile.target);
      if (target === undefined || type === undefined) continue;
      const distance = Math.hypot(position.x - target.x, position.y - target.y);
      if (distance <= ENEMY_TYPES[type].hitRadius) run.inside.push(`bolt ${bolt}, tick ${tick}: ${distance} from its ${type}`);
    }
  }
  return run;
}

/** How far along its flight, seen from above, a bolt was when it hit: 0 at the tower, 1 at its landing point. */
function flightFraction({ at, projectile }: Hit): number {
  const { launchX, launchY, landX, landY } = projectile;
  return Math.hypot(at.x - launchX, at.y - launchY) / Math.hypot(landX - launchX, landY - launchY);
}

/** How far the hit lies outside its target's body circle; negative inside it. */
function depth({ at, centre, type }: Hit): number {
  return Math.hypot(at.x - centre.x, at.y - centre.y) - ENEMY_TYPES[type].hitRadius;
}

/** The target stepped onto the bolt: the hit is inside the body, where the bolt stood when the tick began. */
function walkedInto(hit: Hit): boolean {
  return depth(hit) < -EPSILON && Math.hypot(hit.at.x - hit.from.x, hit.at.y - hit.from.y) < EPSILON;
}

function describeHit(hit: Hit): string {
  return `bolt ${hit.bolt}, tick ${hit.tick}, ${hit.type}: ${depth(hit)} outside its body circle`;
}

function mean(values: readonly number[]): number {
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

describe("hits on the body's surface (#269)", () => {
  let run: Run = { hits: [], unmatched: [], inside: [] };
  beforeAll(() => {
    run = play();
  }, LONG_TEST_TIMEOUT_MS);

  it('ends every bolt that does not miss in an enemyHit on its target, along its own line', () => {
    expect(run.hits.length).toBeGreaterThan(500);
    expect(run.unmatched).toEqual([]);
  });

  it("puts every enemyHit on its target's body circle, around where the target is that tick", () => {
    const off = run.hits.filter((hit) => Math.abs(depth(hit)) > EPSILON && !walkedInto(hit)).map(describeHit);
    expect(off).toEqual([]);
  });

  it('hits where the bolt stands, a step at most inside, when the target walks onto a bolt that was just outside it', () => {
    // Swept contact checks the bolt's own step against where the target is this tick. A target that turns a corner
    // can step onto a bolt hovering just outside it, so the step starts inside and contact is at its start. Walk-ins
    // happen where a target changes heading, so mostly at lane corners; the rate depends on how many shots the towers
    // take at corners. The depth bound is the invariant. The rate is a tripwire for walk-ins becoming routine (e.g.
    // swept contact regressing to checking only the bolt's start). Seed 1 on the lanes to the crater (#448): 26 of
    // 1118 hits, 17 from the starting tower at (3, 12) inside the west lane's kink, 9 from the tower at (1, 17). Limit
    // 1 in 20 is twice that margin. If a layout pushes past it, check the depth bound first, then re-measure and set a
    // limit with a stated margin; don't just raise it until it passes.
    const walkedIn = run.hits.filter(walkedInto);
    expect(walkedIn.length).toBeLessThan(run.hits.length / 20);
    for (const hit of walkedIn) {
      expect(-depth(hit), describeHit(hit)).toBeLessThanOrEqual(ENEMY_TYPES[hit.type].tilesPerSecond * DT + EPSILON);
    }
  });

  it('gives every enemyHit the height of the bolt on its arc at the contact point', () => {
    for (const hit of run.hits) expect(hit.height, `bolt ${hit.bolt}`).toBeCloseTo(boltHeight(hit.projectile, hit.at), 9);
  });

  it('never leaves a bolt alive inside its target’s body', () => {
    expect(run.inside).toEqual([]);
  });

  it('hits a brute earlier in the bolt’s flight than a grunt', () => {
    const brutes = run.hits.filter(({ type }) => type === 'brute').map(flightFraction);
    const grunts = run.hits.filter(({ type }) => type === 'grunt').map(flightFraction);
    expect(brutes.length).toBeGreaterThan(50);
    expect(grunts.length).toBeGreaterThan(50);
    for (const fraction of [...brutes, ...grunts]) expect(fraction).toBeLessThanOrEqual(1 + EPSILON);
    expect(mean(brutes)).toBeLessThan(mean(grunts));
  });
});

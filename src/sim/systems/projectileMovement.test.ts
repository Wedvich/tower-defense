import { describe, expect, it } from 'vitest';
import { Body, Facing, Health, Position, Projectile, Speed } from '../components.ts';
import { ENEMY_TYPES, PROJECTILE_SPEED, TICK_RATE, type Point } from '../config.ts';
import type { Entity, World } from '../ecs/world.ts';
import type { GameEvent } from '../events.ts';
import { selectEvents } from '../selectors.ts';
import { setupGame } from '../setup.ts';
import { Time } from '../singletons.ts';
import { boltHeight } from '../utils/launch.ts';
import { addTowerComponents } from '../utils/tower.ts';
import { createWorld, serialize, step } from '../world.ts';
import { addEnemy, addTower, field, FIELD, FIELD_LANE, fieldWorld, NO_SOURCE, projectiles } from './testing.ts';

/** A test tower at point `(x, y)` of the old 16×13 field, which the start lane crosses as before. */
function addFieldTower(world: World, x: number, y: number, stats: Parameters<typeof addTower>[3]): Entity {
  return addTower(world, FIELD.x + x, FIELD.y + y, stats);
}

const ONE_SHOT = { nextFireTick: 0, fireIntervalTicks: Number.MAX_SAFE_INTEGER };

/** Fires one shot on the first step and returns it with where it lands. */
function fire(world: World): { projectile: Entity; land: { x: number; y: number } } {
  step(world);
  const [projectile] = projectiles(world);
  const data = projectile === undefined ? undefined : world.get(projectile, Projectile);
  if (projectile === undefined || data === undefined) throw new Error('no projectile');
  return { projectile, land: { x: data.landX, y: data.landY } };
}

/** Steps until `projectile` is gone (at most 600 ticks), collecting every event on the way. */
function flyOut(world: World, projectile: Entity): GameEvent[] {
  const events: GameEvent[] = [];
  for (let i = 0; i < 600 && world.exists(projectile); i++) {
    step(world);
    events.push(...selectEvents(world));
  }
  if (world.exists(projectile)) throw new Error('projectile never landed');
  return events;
}

function ofType(events: readonly GameEvent[], type: GameEvent['type']): GameEvent[] {
  return events.filter((event) => event.type === type);
}

describe('ProjectileMovement', () => {
  it('flies at the point its moving target is due at and hits it, exactly once', () => {
    const world = fieldWorld();
    addFieldTower(world, 6, 4.5, { range: 3, damage: 4, ...ONE_SHOT });
    const enemy = addEnemy(world, 5, 1.5);
    const { projectile, land } = fire(world);

    let flightTicks = 0;
    const events: GameEvent[] = [];
    while (world.exists(projectile) && flightTicks < 600) {
      step(world);
      flightTicks += 1;
      events.push(...selectEvents(world));
    }
    for (let i = 0; i < 60; i++) {
      step(world);
      events.push(...selectEvents(world));
    }

    // About 2 tiles at 8 tiles/s: well under a second, more than a tick.
    expect(flightTicks).toBeGreaterThan(1);
    expect(flightTicks).toBeLessThan(TICK_RATE);
    expect(world.get(enemy, Health)).toEqual({ current: 6, max: 10 });
    expect(ofType(events, 'enemyHit')).toEqual([expect.objectContaining({ entity: enemy, damage: 4 })]);
    // It led the enemy: the landing point is on the top leg, east of where the enemy was at the fire tick.
    expect(land.y).toBe(FIELD.y + 2.5);
    expect(land.x).toBeGreaterThan(FIELD.x + 5.1);
  });

  it('flies one straight line at constant speed, its Facing fixed along it', () => {
    const world = fieldWorld();
    // The enemy runs east past the tower, so a homing shot would turn to follow it.
    addFieldTower(world, 5, 5.5, { range: 4, ...ONE_SHOT });
    addEnemy(world, 4, 3);
    const { projectile, land } = fire(world);
    const start = world.get(projectile, Position);
    const heading = world.get(projectile, Facing)?.angle;
    if (start === undefined || heading === undefined) throw new Error('incomplete projectile');
    expect(heading).toBeCloseTo(Math.atan2(land.y - start.y, land.x - start.x), 12);
    const from = { ...start };

    let previous = { ...start };
    while (world.exists(projectile)) {
      step(world);
      const position = world.get(projectile, Position);
      if (position === undefined) break;
      expect(world.get(projectile, Facing)?.angle).toBe(heading);
      // On the line from the tower to the landing point, and moving along it.
      const cross = (position.x - from.x) * Math.sin(heading) - (position.y - from.y) * Math.cos(heading);
      expect(cross).toBeCloseTo(0, 12);
      expect(Math.atan2(position.y - previous.y, position.x - previous.x)).toBeCloseTo(heading, 9);
      previous = { ...position };
    }
    // It stopped on touching the grunt's body, within a step of its last position, short of the landing point.
    expect(Math.hypot(land.x - previous.x, land.y - previous.y)).toBeLessThanOrEqual(PROJECTILE_SPEED / TICK_RATE + ENEMY_TYPES.grunt.hitRadius);
  });

  it('lands without a hit when its target is killed in flight', () => {
    const world = fieldWorld();
    addFieldTower(world, 5, 5.5, { range: 4, ...ONE_SHOT });
    const enemy = addEnemy(world, 5, 1.5);
    const bystander = addEnemy(world, 5, 1.5);
    const { projectile } = fire(world);
    // Death takes it on the next step, as if another shot had landed first.
    world.add(enemy, Health, { current: 0, max: 10 });

    const events = flyOut(world, projectile);
    expect(ofType(events, 'enemyKilled')).toEqual([expect.objectContaining({ entity: enemy })]);
    expect(ofType(events, 'enemyHit')).toEqual([]);
    expect(world.get(bystander, Health)).toEqual({ current: 10, max: 10 });
  });

  it('lands without a hit when its target leaks in flight', () => {
    const world = fieldWorld();
    // Near the exit at (2, 10.5); the enemy is a few ticks from it, the shot a couple of tiles out.
    addFieldTower(world, 4, 8.5, { range: 3, ...ONE_SHOT });
    const enemy = addEnemy(world, FIELD_LANE.length - 0.1, 1.5);
    const { projectile, land } = fire(world);
    expect(land.x).toBeCloseTo(FIELD.x + 2, 12);
    expect(land.y).toBeCloseTo(FIELD.y + 10.5, 12);

    const events = flyOut(world, projectile);
    expect(ofType(events, 'enemyLeaked')).toEqual([expect.objectContaining({ entity: enemy })]);
    expect(ofType(events, 'enemyHit')).toEqual([]);
  });

  it('misses a target that changes speed in flight', () => {
    const world = fieldWorld();
    addFieldTower(world, 6, 4.5, { range: 3, ...ONE_SHOT });
    const enemy = addEnemy(world, 5, 1.5);
    const { projectile } = fire(world);
    world.add(enemy, Speed, { tilesPerSecond: 3 });

    expect(ofType(flyOut(world, projectile), 'enemyHit')).toEqual([]);
    expect(world.get(enemy, Health)).toEqual({ current: 10, max: 10 });
  });

  describe('projectileMissed', () => {
    function landingOf(world: World, projectile: Entity): { x: number; y: number; heading: number; speed: number } {
      const data = world.get(projectile, Projectile);
      if (data === undefined) throw new Error('no projectile');
      return { x: data.landX, y: data.landY, heading: data.launchAngle, speed: data.tilesPerSecond };
    }

    /** Steps until `projectile` is gone, returning the tick it landed on and that step's events. */
    function landingStep(world: World, projectile: Entity): { tick: number; events: GameEvent[]; all: GameEvent[] } {
      const all: GameEvent[] = [];
      for (let i = 0; i < 600; i++) {
        step(world);
        const events = [...selectEvents(world)];
        all.push(...events);
        if (!world.exists(projectile)) return { tick: world.singleton(Time).tick, events, all };
      }
      throw new Error('projectile never landed');
    }

    it('is not emitted for a hit', () => {
      const world = fieldWorld();
      addFieldTower(world, 6, 4.5, { range: 3, ...ONE_SHOT });
      addEnemy(world, 5, 1.5);
      const { projectile } = fire(world);
      const { all } = landingStep(world, projectile);
      expect(ofType(all, 'enemyHit')).toHaveLength(1);
      expect(ofType(all, 'projectileMissed')).toEqual([]);
    });

    it('is emitted once at the landing point when a second tower overkills', () => {
      const world = fieldWorld();
      // Both fire on the first step; the near tower's bolt lands first and kills the grunt.
      addFieldTower(world, 6, 3.5, { range: 3, damage: 10, ...ONE_SHOT });
      addFieldTower(world, 6, 5.5, { range: 4, damage: 10, ...ONE_SHOT });
      const enemy = addEnemy(world, 5, 1.5);
      step(world);
      const shots = projectiles(world);
      expect(shots).toHaveLength(2);
      const flight = (entity: Entity): number => {
        const data = world.get(entity, Projectile);
        const position = world.get(entity, Position);
        if (data === undefined || position === undefined) throw new Error('incomplete projectile');
        return Math.hypot(data.landX - position.x, data.landY - position.y);
      };
      const [first, second] = [...shots].sort((a, b) => flight(a) - flight(b));
      if (first === undefined || second === undefined) throw new Error('missing shot');
      const expected = landingOf(world, second);

      const firstLanding = landingStep(world, first);
      expect(ofType(firstLanding.all, 'enemyHit')).toEqual([expect.objectContaining({ entity: enemy, damage: 10 })]);
      expect(world.exists(enemy)).toBe(false);
      expect(world.exists(second)).toBe(true);

      const { tick, events, all } = landingStep(world, second);
      expect(ofType(events, 'projectileMissed')).toEqual([{ type: 'projectileMissed', entity: second, ...expected, tick }]);
      expect(ofType([...firstLanding.all, ...all], 'projectileMissed')).toHaveLength(1);
      expect(ofType(all, 'enemyHit')).toEqual([]);
    });

    it('is emitted when the target is alive but off the bolt\'s path', () => {
      const world = fieldWorld();
      addFieldTower(world, 6, 4.5, { range: 3, ...ONE_SHOT });
      const enemy = addEnemy(world, 5, 1.5);
      const { projectile } = fire(world);
      const expected = landingOf(world, projectile);
      world.add(enemy, Speed, { tilesPerSecond: 3 });

      const { tick, events, all } = landingStep(world, projectile);
      expect(world.exists(enemy)).toBe(true);
      expect(ofType(events, 'projectileMissed')).toEqual([
        { type: 'projectileMissed', entity: projectile, ...expected, tick },
      ]);
      expect(ofType(all, 'projectileMissed')).toHaveLength(1);
      expect(ofType(all, 'enemyHit')).toEqual([]);
    });

    it('is not emitted when two lethal bolts land on the same tick: both hit, one kill', () => {
      const world = fieldWorld();
      addFieldTower(world, 6, 4.5, { range: 3, damage: 10, ...ONE_SHOT });
      addFieldTower(world, 6, 4.5, { range: 3, damage: 10, ...ONE_SHOT });
      const enemy = addEnemy(world, 5, 1.5);
      step(world);
      const [first, second] = projectiles(world);
      if (first === undefined || second === undefined) throw new Error('missing shot');

      const { tick, events, all } = landingStep(world, first);
      expect(world.exists(second)).toBe(false);
      expect(world.exists(enemy)).toBe(false);
      const hit = { type: 'enemyHit', entity: enemy, x: expect.any(Number), y: expect.any(Number), height: expect.any(Number), assetId: 'enemy.grunt', damage: 10, armourDamage: 0, corroded: false, tick };
      expect(events.filter(({ type }) => type !== 'projectileMissed')).toEqual([
        hit,
        hit,
        expect.objectContaining({ type: 'enemyKilled', entity: enemy, tick }),
      ]);
      expect(ofType(all, 'projectileMissed')).toEqual([]);
      expect(ofType(all, 'enemyKilled')).toHaveLength(1);
    });

    it('accounts for every bolt that lands in a two-tower game: one hit or one miss each, on its landing tick', () => {
      const world = createWorld({ seed: 1 });
      setupGame(world);
      const tower = world.create();
      // The start region's (1, 12), beside the starting tower in the west lane's kink, so both fire on one stretch.
      addTowerComponents((def, data) => world.add(tower, def, data), field(-1, 10));
      let flying = new Set<Entity>();
      let landedTotal = 0;
      let missedTotal = 0;
      const mismatches: string[] = [];
      for (let i = 0; i < 7200; i++) {
        step(world);
        const events = selectEvents(world);
        const landed = [...flying].filter((entity) => !world.exists(entity));
        const missed = events.flatMap((event) => (event.type === 'projectileMissed' ? [event.entity] : []));
        const hits = ofType(events, 'enemyHit').length;
        const tick = world.singleton(Time).tick;
        if (hits + missed.length !== landed.length) {
          mismatches.push(`tick ${tick}: ${landed.length} landed, ${hits} hit, ${missed.length} missed`);
        }
        if (new Set(missed).size !== missed.length || !missed.every((entity) => landed.includes(entity))) {
          mismatches.push(`tick ${tick}: misses ${missed.join()} not one each of landed ${landed.join()}`);
        }
        landedTotal += landed.length;
        missedTotal += missed.length;
        flying = new Set(projectiles(world));
      }
      expect(mismatches).toEqual([]);
      // Guards the setup: plenty of landings, some misses. Before #140's fix, ticks 661 and 2191 had a silent bolt. 3600
      // ticks, not 3000, since the west lane's walk in (#448) puts fewer than 50 bolts in the first 3000.
      expect(landedTotal).toBeGreaterThan(50);
      expect(missedTotal).toBeGreaterThan(0);
    });
  });

  describe('contact with the body', () => {
    /** A bolt flying from `from` to `land` at `tilesPerSecond`, launched level, aimed at `target`. */
    function addBolt(world: World, from: Point, land: Point, tilesPerSecond: number, target: Entity): Entity {
      const entity = world.create();
      world.add(entity, Projectile, {
        source: NO_SOURCE,
        target,
        damage: 3,
        onHit: null,
        tilesPerSecond,
        launchX: from.x,
        launchY: from.y,
        landX: land.x,
        landY: land.y,
        launchAngle: Math.atan2(land.y - from.y, land.x - from.x),
        launchPitch: 0,
        launchTick: 0,
      });
      world.add(entity, Position, { ...from });
      return entity;
    }

    /** A target standing still at `at` with a body of `radius`. */
    function addTarget(world: World, at: Point, radius: number): Entity {
      const entity = world.create();
      world.add(entity, Position, { ...at });
      world.add(entity, Health, { current: 10, max: 10 });
      world.add(entity, Body, { radius });
      return entity;
    }

    /** Steps until `projectile` is gone: the tick it ended on, that step's events and where it was last. */
    function untilGone(world: World, projectile: Entity): { tick: number; events: GameEvent[]; last: Point } {
      for (let i = 0; i < 600; i++) {
        const position = world.get(projectile, Position);
        if (position === undefined) throw new Error('no position');
        const last = { ...position };
        step(world);
        if (!world.exists(projectile)) return { tick: world.singleton(Time).tick, events: [...selectEvents(world)], last };
      }
      throw new Error('projectile never ended');
    }

    it('hits a brute sooner than a grunt from the same shot, nearer the tower', () => {
      const shoot = (radius: number): { tick: number; x: number } => {
        const world = fieldWorld();
        addFieldTower(world, 6, 4.5, { range: 3, ...ONE_SHOT });
        const enemy = addEnemy(world, 5, 1.5);
        world.add(enemy, Body, { radius });
        const { projectile } = fire(world);
        const { tick, events } = untilGone(world, projectile);
        const [hit] = ofType(events, 'enemyHit');
        if (hit?.type !== 'enemyHit') throw new Error('no hit');
        return { tick, x: Math.hypot(hit.x - (FIELD.x + 6), hit.y - (FIELD.y + 4.5)) };
      };
      const grunt = shoot(ENEMY_TYPES.grunt.hitRadius);
      const brute = shoot(ENEMY_TYPES.brute.hitRadius);
      expect(brute.tick).toBeLessThan(grunt.tick);
      expect(brute.x).toBeLessThan(grunt.x);
    });

    it('stops on the body circle and on its path, and applies the damage in the tick of contact', () => {
      const world = fieldWorld();
      addFieldTower(world, 6, 4.5, { range: 3, damage: 4, ...ONE_SHOT });
      const enemy = addEnemy(world, 5, 1.5);
      const { projectile, land } = fire(world);
      const data = world.get(projectile, Projectile);
      if (data === undefined) throw new Error('no projectile');
      const launch = { x: data.launchX, y: data.launchY };

      const { tick, events } = untilGone(world, projectile);
      const [hit] = ofType(events, 'enemyHit');
      if (hit?.type !== 'enemyHit') throw new Error('no hit');
      const centre = world.get(enemy, Position);
      if (centre === undefined) throw new Error('enemy gone');
      expect(hit).toMatchObject({ entity: enemy, damage: 4, tick });
      expect(world.get(enemy, Health)).toEqual({ current: 6, max: 10 });
      // On the body circle around where the enemy is this tick, short of the landing point.
      expect(Math.hypot(hit.x - centre.x, hit.y - centre.y)).toBeCloseTo(ENEMY_TYPES.grunt.hitRadius, 9);
      const along = (hit.x - launch.x) * (land.x - launch.x) + (hit.y - launch.y) * (land.y - launch.y);
      const cross = (hit.x - launch.x) * (land.y - launch.y) - (hit.y - launch.y) * (land.x - launch.x);
      expect(cross).toBeCloseTo(0, 9);
      expect(along).toBeGreaterThan(0);
      expect(Math.hypot(hit.x - launch.x, hit.y - launch.y)).toBeLessThan(Math.hypot(land.x - launch.x, land.y - launch.y));
      expect(hit.height).toBeCloseTo(boltHeight(data, hit), 12);
      expect(hit.height).toBeGreaterThan(0);
    });

    it('hits with a bolt whose step is longer than the body, where the body is, not at a step end', () => {
      const world = fieldWorld();
      const target = addTarget(world, { x: 5, y: 5 }, 0.17);
      // 4 tiles a tick: steps end at x = 4 and 8, both clear of the body.
      const projectile = addBolt(world, { x: 0, y: 5 }, { x: 10, y: 5 }, 4 * TICK_RATE, target);
      const { events } = untilGone(world, projectile);
      expect(events).toEqual([{ type: 'enemyHit', entity: target, x: expect.closeTo(4.83, 12), y: 5, height: expect.any(Number), assetId: '', damage: 3, armourDamage: 0, corroded: false, tick: 2 }]);
      expect(world.get(target, Health)?.current).toBe(7);
    });

    it('misses a target standing off its path, at its landing point', () => {
      const world = fieldWorld();
      const target = addTarget(world, { x: 5, y: 5.2 }, 0.17);
      const projectile = addBolt(world, { x: 0, y: 5 }, { x: 10, y: 5 }, PROJECTILE_SPEED, target);
      const { events, last } = untilGone(world, projectile);
      expect(events).toEqual([expect.objectContaining({ type: 'projectileMissed', entity: projectile, x: 10, y: 5 })]);
      expect(last.x).toBeGreaterThan(9.8);
      expect(world.get(target, Health)?.current).toBe(10);
    });

    it('hits a target killed earlier in the same tick, and misses one already removed', () => {
      const world = fieldWorld();
      const dying = addTarget(world, { x: 5, y: 5 }, 0.17);
      const gone = addTarget(world, { x: 5, y: 6 }, 0.17);
      const hitsDying = addBolt(world, { x: 4.75, y: 5 }, { x: 10, y: 5 }, PROJECTILE_SPEED, dying);
      const missesGone = addBolt(world, { x: 4.5, y: 6 }, { x: 5.5, y: 6 }, PROJECTILE_SPEED, gone);
      world.add(dying, Health, { current: 0, max: 10 });
      world.destroy(gone);

      const events: GameEvent[] = [];
      for (let i = 0; i < 20; i++) {
        step(world);
        events.push(...selectEvents(world));
      }
      expect(world.exists(hitsDying)).toBe(false);
      expect(world.exists(missesGone)).toBe(false);
      expect(ofType(events, 'enemyHit')).toEqual([expect.objectContaining({ entity: dying, damage: 3 })]);
      expect(ofType(events, 'projectileMissed')).toEqual([expect.objectContaining({ entity: missesGone, x: 5.5, y: 6 })]);
    });
  });

  it('plays out the same on the same seed', () => {
    const run = (): { events: GameEvent[]; world: string } => {
      const world = fieldWorld();
      setupGame(world);
      const events: GameEvent[] = [];
      for (let i = 0; i < 6000; i++) {
        step(world);
        events.push(...selectEvents(world));
      }
      return { events, world: serialize(world) };
    };
    const first = run();
    expect(ofType(first.events, 'enemyHit').length).toBeGreaterThan(20);
    expect(run()).toEqual(first);
  });
});

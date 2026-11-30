import { describe, expect, it } from 'vitest';
import { Facing, Health, Position, Projectile, Speed } from '../components.ts';
import { PATH_WAYPOINTS, PROJECTILE_HIT_RADIUS, PROJECTILE_SPEED, TICK_RATE } from '../config.ts';
import type { Entity, World } from '../ecs/world.ts';
import type { GameEvent } from '../events.ts';
import { selectEvents } from '../selectors.ts';
import { setupGame } from '../setup.ts';
import { Time } from '../singletons.ts';
import { pathLength } from '../utils/path.ts';
import { addTowerComponents } from '../utils/tower.ts';
import { createWorld, serialize, step } from '../world.ts';
import { addEnemy, addTower, projectiles } from './testing.ts';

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
  it('lands where its moving target is due and hits it there, exactly once', () => {
    const world = createWorld({ seed: 1 });
    addTower(world, 6, 4.5, { range: 3, damage: 4, ...ONE_SHOT });
    const enemy = addEnemy(world, 5, 1.5);
    const { projectile, land } = fire(world);

    let flightTicks = 0;
    const events: GameEvent[] = [];
    while (world.exists(projectile) && flightTicks < 600) {
      step(world);
      flightTicks += 1;
      events.push(...selectEvents(world));
      const position = world.get(enemy, Position);
      // On the landing tick the enemy stands within the hit radius of the landing point.
      if (!world.exists(projectile) && position !== undefined) {
        expect(Math.hypot(position.x - land.x, position.y - land.y)).toBeLessThanOrEqual(PROJECTILE_HIT_RADIUS);
      }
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
    expect(land.y).toBe(2.5);
    expect(land.x).toBeGreaterThan(5.1);
  });

  it('flies one straight line at constant speed, its Facing fixed along it', () => {
    const world = createWorld({ seed: 1 });
    // The enemy runs east past the tower, so a homing shot would turn to follow it.
    addTower(world, 5, 5.5, { range: 4, ...ONE_SHOT });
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
    // Its last step before landing (and being removed) left less than a step to go.
    expect(Math.hypot(land.x - previous.x, land.y - previous.y)).toBeLessThanOrEqual(PROJECTILE_SPEED / TICK_RATE);
  });

  it('lands without a hit when its target is killed in flight', () => {
    const world = createWorld({ seed: 1 });
    addTower(world, 5, 5.5, { range: 4, ...ONE_SHOT });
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
    const world = createWorld({ seed: 1 });
    // Near the exit at (0, 10.5); the enemy is a few ticks from it, the shot a couple of tiles out.
    addTower(world, 2, 8.5, { range: 3, ...ONE_SHOT });
    const enemy = addEnemy(world, pathLength(PATH_WAYPOINTS) - 0.1, 1.5);
    const { projectile, land } = fire(world);
    expect(land.x).toBeCloseTo(0, 12);
    expect(land.y).toBeCloseTo(10.5, 12);

    const events = flyOut(world, projectile);
    expect(ofType(events, 'enemyLeaked')).toEqual([expect.objectContaining({ entity: enemy })]);
    expect(ofType(events, 'enemyHit')).toEqual([]);
  });

  it('misses a target that changes speed in flight', () => {
    const world = createWorld({ seed: 1 });
    addTower(world, 6, 4.5, { range: 3, ...ONE_SHOT });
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
      const world = createWorld({ seed: 1 });
      addTower(world, 6, 4.5, { range: 3, ...ONE_SHOT });
      addEnemy(world, 5, 1.5);
      const { projectile } = fire(world);
      const { all } = landingStep(world, projectile);
      expect(ofType(all, 'enemyHit')).toHaveLength(1);
      expect(ofType(all, 'projectileMissed')).toEqual([]);
    });

    it('is emitted once at the landing point when a second tower overkills', () => {
      const world = createWorld({ seed: 1 });
      // Both fire on the first step; the near tower's bolt lands first and kills the grunt.
      addTower(world, 6, 3.5, { range: 3, damage: 10, ...ONE_SHOT });
      addTower(world, 6, 5.5, { range: 4, damage: 10, ...ONE_SHOT });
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

    it('is emitted when the target is alive but out of the hit radius', () => {
      const world = createWorld({ seed: 1 });
      addTower(world, 6, 4.5, { range: 3, ...ONE_SHOT });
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
      const world = createWorld({ seed: 1 });
      addTower(world, 6, 4.5, { range: 3, damage: 10, ...ONE_SHOT });
      addTower(world, 6, 4.5, { range: 3, damage: 10, ...ONE_SHOT });
      const enemy = addEnemy(world, 5, 1.5);
      step(world);
      const [first, second] = projectiles(world);
      if (first === undefined || second === undefined) throw new Error('missing shot');

      const { tick, events, all } = landingStep(world, first);
      expect(world.exists(second)).toBe(false);
      expect(world.exists(enemy)).toBe(false);
      const hit = { type: 'enemyHit', entity: enemy, x: expect.any(Number), y: expect.any(Number), damage: 10, tick };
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
      // A tile where the two towers' bolts often land on the same grunt on the same tick.
      addTowerComponents((def, data) => world.add(tower, def, data), { x: 3, y: 6 });
      let flying = new Set<Entity>();
      let landedTotal = 0;
      let missedTotal = 0;
      const mismatches: string[] = [];
      for (let i = 0; i < 3000; i++) {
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
      // Guards the setup: plenty of landings, some misses. Before #140's fix, ticks 661 and 2191 had a silent bolt.
      expect(landedTotal).toBeGreaterThan(50);
      expect(missedTotal).toBeGreaterThan(0);
    });
  });

  it('plays out the same on the same seed', () => {
    const run = (): { events: GameEvent[]; world: string } => {
      const world = createWorld({ seed: 1 });
      setupGame(world);
      const events: GameEvent[] = [];
      for (let i = 0; i < 3000; i++) {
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

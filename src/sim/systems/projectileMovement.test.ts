import { describe, expect, it } from 'vitest';
import { Facing, Health, Position, Projectile, Speed } from '../components.ts';
import { PATH_WAYPOINTS, PROJECTILE_HIT_RADIUS, PROJECTILE_SPEED, TICK_RATE } from '../config.ts';
import type { Entity, World } from '../ecs/world.ts';
import type { GameEvent } from '../events.ts';
import { selectEvents } from '../selectors.ts';
import { setupGame } from '../setup.ts';
import { pathLength } from '../utils/path.ts';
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

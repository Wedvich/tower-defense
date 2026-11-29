import { describe, expect, it } from 'vitest';
import { Facing, Health, Position, PreviousPosition } from '../components.ts';
import { PROJECTILE_SPEED, TICK_RATE } from '../config.ts';
import type { GameEvent } from '../events.ts';
import { selectEvents } from '../selectors.ts';
import { createWorld, step } from '../world.ts';
import { addEnemy, addTower, projectiles } from './testing.ts';

const ONE_SHOT = { nextFireTick: 0, fireIntervalTicks: Number.MAX_SAFE_INTEGER };

function hits(events: readonly GameEvent[]): GameEvent[] {
  return events.filter(({ type }) => type === 'enemyHit');
}

describe('ProjectileMovement', () => {
  it('homes on a moving target and applies its damage exactly once, on arrival', () => {
    const world = createWorld({ seed: 1 });
    addTower(world, 6, 4.5, { range: 3, damage: 4, ...ONE_SHOT });
    const enemy = addEnemy(world, 5, 1.5);

    const seen: GameEvent[] = [];
    let flightTicks = 0;
    step(world);
    while (projectiles(world).length > 0 && flightTicks < 600) {
      step(world);
      flightTicks += 1;
      seen.push(...hits(selectEvents(world)));
    }
    for (let i = 0; i < 60; i++) {
      step(world);
      seen.push(...hits(selectEvents(world)));
    }

    // About 2 tiles at 8 tiles/s: well under a second, more than a tick.
    expect(flightTicks).toBeGreaterThan(1);
    expect(flightTicks).toBeLessThan(TICK_RATE);
    expect(world.get(enemy, Health)).toEqual({ current: 6, max: 10 });
    expect(seen).toHaveLength(1);
    const [hit] = seen;
    const position = world.get(enemy, Position);
    if (hit?.type !== 'enemyHit' || position === undefined) throw new Error('no hit');
    expect(hit).toMatchObject({ entity: enemy, damage: 4 });
    // The event carries where the enemy was when hit: on the top leg, a little east of where it started.
    expect(hit.y).toBe(2.5);
    expect(hit.x).toBeGreaterThan(5);
    expect(hit.x).toBeLessThan(position.x);
  });

  it('points the way it flies, turning as it homes', () => {
    const world = createWorld({ seed: 1 });
    // The enemy runs east past the tower, so the bolt has to turn to follow it.
    addTower(world, 5, 5.5, { range: 4, ...ONE_SHOT });
    addEnemy(world, 4, 3);
    step(world);

    const angles = new Set<number>();
    for (let i = 0; i < 600; i++) {
      step(world);
      const [projectile] = projectiles(world);
      if (projectile === undefined) break;
      const position = world.get(projectile, Position);
      const previous = world.get(projectile, PreviousPosition);
      const facing = world.get(projectile, Facing);
      if (position === undefined || previous === undefined || facing === undefined) throw new Error('incomplete projectile');
      if (position.x === previous.x && position.y === previous.y) continue;
      expect(facing.angle).toBeCloseTo(Math.atan2(position.y - previous.y, position.x - previous.x), 9);
      angles.add(facing.angle);
    }
    expect(angles.size).toBeGreaterThan(1);
  });

  it('flies to where a vanished target was last seen and disappears there without dealing damage', () => {
    const world = createWorld({ seed: 1 });
    addTower(world, 5, 5.5, { range: 4, ...ONE_SHOT });
    const enemy = addEnemy(world, 5, 0);
    const bystander = addEnemy(world, 5, 0);
    step(world);
    const [projectile] = projectiles(world);
    if (projectile === undefined) throw new Error('no projectile');
    world.destroy(enemy);

    let last = { x: 0, y: 0 };
    const events: GameEvent[] = [];
    for (let i = 0; i < 600 && world.exists(projectile); i++) {
      const position = world.get(projectile, Position);
      if (position !== undefined) last = { ...position };
      step(world);
      events.push(...selectEvents(world));
    }

    expect(world.exists(projectile)).toBe(false);
    // Its last tick started within one step of the target's last position: (5, 2.5).
    expect(Math.hypot(last.x - 5, last.y - 2.5)).toBeLessThanOrEqual(PROJECTILE_SPEED / TICK_RATE + 1e-9);
    expect(events).toEqual([]);
    expect(world.get(bystander, Health)).toEqual({ current: 10, max: 10 });
  });
});

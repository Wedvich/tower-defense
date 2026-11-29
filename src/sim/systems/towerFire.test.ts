import { describe, expect, it } from 'vitest';
import { Facing, Health, Position, PreviousPosition, Projectile, Renderable } from '../components.ts';
import { PROJECTILE_SPEED } from '../config.ts';
import { selectClock } from '../selectors.ts';
import { createWorld, step } from '../world.ts';
import { addEnemy, addTower, projectiles } from './testing.ts';

describe('TowerFire', () => {
  it('fires as soon as it has a target, then once every fireIntervalTicks', () => {
    const world = createWorld({ seed: 1 });
    addTower(world, 5, 2.5, { range: 2, fireIntervalTicks: 30 });
    const enemy = addEnemy(world, 4, 0);
    world.add(enemy, Health, { current: 1000, max: 1000 });

    const seen = new Set<number>();
    const fireTicks: number[] = [];
    for (let i = 0; i < 70; i++) {
      step(world);
      for (const projectile of projectiles(world)) {
        if (seen.has(projectile)) continue;
        seen.add(projectile);
        fireTicks.push(selectClock(world).tick);
      }
    }
    expect(fireTicks).toEqual([1, 31, 61]);
  });

  it('holds fire without a target, and fires on the tick one comes into range', () => {
    const world = createWorld({ seed: 1 });
    addTower(world, 5, 2.5, { range: 2 });
    for (let i = 0; i < 10; i++) step(world);
    expect(projectiles(world)).toEqual([]);

    addEnemy(world, 4, 0);
    step(world);
    expect(projectiles(world)).toHaveLength(1);
  });

  it('spawns a projectile.bolt at the tower, facing the target, carrying its damage', () => {
    const world = createWorld({ seed: 1 });
    addTower(world, 5, 4.5, { range: 3, damage: 7 });
    const enemy = addEnemy(world, 5, 0);
    step(world);

    const [projectile] = projectiles(world);
    if (projectile === undefined) throw new Error('no projectile');
    expect(world.get(projectile, Position)).toEqual({ x: 5, y: 4.5 });
    expect(world.get(projectile, PreviousPosition)).toEqual({ x: 5, y: 4.5 });
    expect(world.get(projectile, Renderable)).toEqual({ assetId: 'projectile.bolt' });
    // The enemy is due north (-y) of the tower.
    expect(world.get(projectile, Facing)?.angle).toBeCloseTo(-Math.PI / 2, 12);
    expect(world.get(projectile, Projectile)).toEqual({
      target: enemy,
      damage: 7,
      tilesPerSecond: PROJECTILE_SPEED,
      lastX: 5,
      lastY: 2.5,
    });
  });
});

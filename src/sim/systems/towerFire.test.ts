import { describe, expect, it } from 'vitest';
import { Facing, Health, Position, PreviousFacing, PreviousPosition, Projectile, Renderable } from '../components.ts';
import { PROJECTILE_SPEED, TICK_RATE, TOWER_AIM_TOLERANCE } from '../config.ts';
import type { Entity, World } from '../ecs/world.ts';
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

  it('spawns a projectile.bolt at the tower, facing the target, carrying its damage and source', () => {
    const world = createWorld({ seed: 1 });
    const tower = addTower(world, 5, 4.5, { range: 3, damage: 7 });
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
      source: tower,
      target: enemy,
      damage: 7,
      tilesPerSecond: PROJECTILE_SPEED,
      lastX: 5,
      lastY: 2.5,
      launchAngle: -Math.PI / 2,
      launchTick: 1,
    });
  });
});

describe('TowerFire alignment', () => {
  const DEG = Math.PI / 180;

  /** Tower at (5, 2.5) facing east, turning 30° a tick, with a tough enemy due west (180°): a 6-tick turn. */
  function misaligned(nextFireTick: number): { world: World; tower: Entity } {
    const world = createWorld({ seed: 1 });
    const tower = addTower(world, 5, 2.5, { range: 2, nextFireTick, turnRadiansPerSecond: 30 * DEG * TICK_RATE });
    const enemy = addEnemy(world, 4, 0);
    world.add(enemy, Health, { current: 1000, max: 1000 });
    return { world, tower };
  }

  /** The tick of each new projectile over `ticks` steps. */
  function fireTicks(world: World, ticks: number): number[] {
    const seen = new Set<number>();
    const result: number[] = [];
    for (let i = 0; i < ticks; i++) {
      step(world);
      for (const projectile of projectiles(world)) {
        if (seen.has(projectile)) continue;
        seen.add(projectile);
        result.push(selectClock(world).tick);
      }
    }
    return result;
  }

  it('holds fire while turning, even with the cooldown over, and fires on the first aligned tick', () => {
    const { world, tower } = misaligned(0);
    expect(fireTicks(world, 5)).toEqual([]);
    expect(Math.abs(world.get(tower, Facing)?.angle ?? 0)).toBeLessThan(180 * DEG - TOWER_AIM_TOLERANCE);
    // Aligned on tick 6; the cooldown restarts from there.
    expect(fireTicks(world, 40)).toEqual([6, 36]);
  });

  it('waits out the cooldown when it aligns before the cooldown is over', () => {
    const { world } = misaligned(20);
    expect(fireTicks(world, 30)).toEqual([20]);
  });

  it('fires within the aim tolerance, but not just outside it', () => {
    for (const [offset, fires] of [
      [TOWER_AIM_TOLERANCE * 0.99, true],
      [TOWER_AIM_TOLERANCE * 1.01, false],
    ] as const) {
      const world = createWorld({ seed: 1 });
      // Turning is too slow to close the gap within the one tick under test.
      const tower = addTower(world, 5, 2.5, { range: 2, turnRadiansPerSecond: 0 });
      addEnemy(world, 4, 0);
      world.add(tower, Facing, { angle: Math.PI - offset });
      step(world);
      expect(projectiles(world).length > 0).toBe(fires);
    }
  });

  it('launches the projectile along the tower facing', () => {
    const world = createWorld({ seed: 1 });
    const tower = addTower(world, 5, 2.5, { range: 2, turnRadiansPerSecond: 0 });
    addEnemy(world, 4, 0);
    const facing = Math.PI - TOWER_AIM_TOLERANCE / 2;
    world.add(tower, Facing, { angle: facing });
    step(world);
    const [projectile] = projectiles(world);
    if (projectile === undefined) throw new Error('no projectile');
    expect(world.get(projectile, Facing)?.angle).toBe(facing);
    expect(world.get(projectile, Projectile)).toMatchObject({ launchAngle: facing, launchTick: 1 });

    // Facing turns to home; the launch heading and tick stay, for the renderer to launch a bolt it first draws later.
    step(world);
    step(world);
    expect(world.get(projectile, Facing)?.angle).not.toBe(facing);
    expect(world.get(projectile, Projectile)).toMatchObject({ launchAngle: facing, launchTick: 1 });
  });

  it('spawns the projectile with PreviousFacing, one tick behind Facing as it turns to home', () => {
    const world = createWorld({ seed: 1 });
    const tower = addTower(world, 5, 2.5, { range: 2, turnRadiansPerSecond: 0 });
    addEnemy(world, 4, 0);
    const launch = Math.PI - TOWER_AIM_TOLERANCE / 2;
    world.add(tower, Facing, { angle: launch });
    step(world);
    const [projectile] = projectiles(world);
    if (projectile === undefined) throw new Error('no projectile');
    expect(world.get(projectile, PreviousFacing)).toEqual({ angle: launch });

    step(world);
    // It turns from the tower's slightly-off facing to fly straight at the target.
    expect(world.get(projectile, PreviousFacing)).toEqual({ angle: launch });
    expect(world.get(projectile, Facing)?.angle).not.toBe(launch);
  });
});

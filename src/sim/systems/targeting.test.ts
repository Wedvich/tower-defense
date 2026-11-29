import { describe, expect, it } from 'vitest';
import { Facing, Health, PathProgress, Tower } from '../components.ts';
import type { Entity, World } from '../ecs/world.ts';
import { createWorld, step } from '../world.ts';
import { addEnemy, addTower } from './testing.ts';

// Tower on the top leg of the U (y = 2.5) with range 2: an enemy `d` tiles along the path stands at (d, 2.5).
const TOWER_X = 5;
const TOWER_Y = 2.5;

function setup(): { world: World; tower: Entity } {
  const world = createWorld({ seed: 1 });
  // Huge cooldown: these tests are about aiming, not firing.
  const tower = addTower(world, TOWER_X, TOWER_Y, { range: 2, nextFireTick: Number.MAX_SAFE_INTEGER });
  return { world, tower };
}

function targetOf(world: World, tower: Entity): Entity | null | undefined {
  return world.get(tower, Tower)?.target;
}

describe('Targeting', () => {
  it('picks the enemy in range furthest along the path, ignoring one further on but out of range', () => {
    const { world, tower } = setup();
    addEnemy(world, 4, 0);
    const furthestInRange = addEnemy(world, 6, 0);
    addEnemy(world, 7.5, 0);
    step(world);
    expect(targetOf(world, tower)).toBe(furthestInRange);
  });

  it('breaks ties on path distance by lowest entity id', () => {
    const { world, tower } = setup();
    const first = addEnemy(world, 5, 0);
    addEnemy(world, 5, 0);
    step(world);
    expect(targetOf(world, tower)).toBe(first);
  });

  it('counts an enemy exactly at the range as in range, and one just past it as out', () => {
    const edge = setup();
    const atEdge = addEnemy(edge.world, TOWER_X - 2, 0);
    step(edge.world);
    expect(targetOf(edge.world, edge.tower)).toBe(atEdge);

    const past = setup();
    addEnemy(past.world, TOWER_X - 2.01, 0);
    step(past.world);
    expect(targetOf(past.world, past.tower)).toBeNull();
  });

  it('keeps its target while it is alive and in range, then switches to the best remaining one', () => {
    const { world, tower } = setup();
    const first = addEnemy(world, 4, 0);
    step(world);
    expect(targetOf(world, tower)).toBe(first);

    const further = addEnemy(world, 6, 0);
    const behind = addEnemy(world, 4.5, 0);
    step(world);
    expect(targetOf(world, tower)).toBe(first);

    const progress = world.get(first, PathProgress);
    if (progress === undefined) throw new Error('no progress');
    progress.distance = 2.5;
    step(world);
    expect(targetOf(world, tower)).toBe(further);

    const health = world.get(further, Health);
    if (health === undefined) throw new Error('no health');
    health.current = 0;
    step(world);
    expect(targetOf(world, tower)).toBe(behind);
  });

  it('drops a target that is gone and has nothing to aim at with no enemy in range', () => {
    const { world, tower } = setup();
    const enemy = addEnemy(world, 4, 0);
    step(world);
    world.destroy(enemy);
    step(world);
    expect(targetOf(world, tower)).toBeNull();
  });

  it('faces its target', () => {
    const { world, tower } = setup();
    addEnemy(world, 4, 0);
    step(world);
    expect(world.get(tower, Facing)?.angle).toBeCloseTo(Math.PI, 12);
  });
});

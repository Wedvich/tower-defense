import { describe, expect, it } from 'vitest';
import { Enemy, Health, PathProgress, Position, Tower, type PositionData } from '../components.ts';
import type { Entity, World } from '../ecs/world.ts';
import { regionAt } from '../map/query.ts';
import { GameMap, Regions } from '../singletons.ts';
import { addEnemy, addTower, field, FIELD_LANE, fieldWorld } from '../systems/testing.ts';
import { step } from '../world.ts';
import { isDead } from './damage.ts';
import { buildEnemyGrid, ENEMY_GRID_CELL, furthestInRange } from './enemyGrid.ts';
import { inFog } from './regions.ts';

const C = ENEMY_GRID_CELL;

/** A world on the field map with every region unlocked, so the fog only matters where a test locks a region. */
function openWorld(): World {
  const world = fieldWorld();
  world.singleton(Regions).unlocked.fill(true);
  return world;
}

/** An enemy standing at `(x, y)`, `along` tiles along its lane. */
function enemyAt(world: World, x: number, y: number, along: number): Entity {
  const enemy = addEnemy(world, along, 0);
  const position = world.get(enemy, Position);
  const progress = world.get(enemy, PathProgress);
  if (position === undefined || progress === undefined) throw new Error('no position');
  position.x = x;
  position.y = y;
  progress.distance = along;
  return enemy;
}

/** The scan `Targeting` did before the grid: every enemy, ascending id, strictly further along wins. */
function fullScan(world: World, from: PositionData, range: number): Entity | null {
  let best: Entity | null = null;
  let bestDistance = -Infinity;
  for (const [entity, , position, progress] of world.query(Enemy, Position, PathProgress)) {
    if (progress.distance <= bestDistance || isDead(world, entity) || inFog(world, position)) continue;
    if (Math.sqrt((position.x - from.x) ** 2 + (position.y - from.y) ** 2) > range) continue;
    best = entity;
    bestDistance = progress.distance;
  }
  return best;
}

function kill(world: World, enemy: Entity): void {
  const health = world.get(enemy, Health);
  if (health === undefined) throw new Error('no health');
  health.current = 0;
}

function pick(world: World, from: PositionData, range: number): Entity | null {
  return furthestInRange(world, buildEnemyGrid(world), from, range, 'any');
}

describe('furthestInRange', () => {
  it('finds nothing on an empty map, wherever it looks', () => {
    const world = openWorld();
    expect(pick(world, { x: 10, y: 10 }, 4.5)).toBeNull();
    expect(pick(world, { x: -50, y: 500 }, 1000)).toBeNull();
  });

  it('finds an enemy exactly on a cell border from either side, and one exactly at the range across a border', () => {
    const world = openWorld();
    const border = 3 * C;
    const onBorder = enemyAt(world, border, 10.5, 1);
    // West of the border, reaching exactly to it; east of it, reaching back exactly to it.
    expect(pick(world, { x: border - 2, y: 10.5 }, 2)).toBe(onBorder);
    expect(pick(world, { x: border + 2, y: 10.5 }, 2)).toBe(onBorder);
    expect(pick(world, { x: border - 2.01, y: 10.5 }, 2)).toBeNull();

    // A 3-4-5 triangle: exactly 5 away, three cells over and one down.
    const diagonal = openWorld();
    const atRange = enemyAt(diagonal, 1.5 + 3, 1.5 + 4, 1);
    expect(pick(diagonal, { x: 1.5, y: 1.5 }, 5)).toBe(atRange);
    expect(pick(diagonal, { x: 1.5, y: 1.5 }, 4.999)).toBeNull();
  });

  it('reads every cell a long range spans and picks the furthest along, ties to the lowest id', () => {
    const world = openWorld();
    const centre = { x: 30, y: 30 };
    enemyAt(world, 30 + 11, 30, 5);
    const furthest = enemyAt(world, 30 - 8, 30 + 8, 9);
    enemyAt(world, 30 - 8, 30 + 8.5, 9);
    enemyAt(world, 30, 30 - 13, 20); // just out of reach
    expect(pick(world, centre, 12)).toBe(furthest);
  });

  it('skips dead enemies, enemies in the fog and enemies with no lane progress, though each is further along', () => {
    const world = openWorld();
    const live = enemyAt(world, 30, 30, 1);
    kill(world, enemyAt(world, 31, 30, 5));
    enemyAt(world, 30, 19.5, 6);
    const region = regionAt(world.singleton(GameMap), 30, 19);
    if (region === undefined) throw new Error('no region');
    world.singleton(Regions).unlocked[region] = false;
    world.remove(enemyAt(world, 30, 31, 7), PathProgress);
    expect(pick(world, { x: 30, y: 25 }, 6)).toBe(live);
  });

  it('picks what the full scan picks, for enemies on and off the map, on borders and at the range limit', () => {
    const world = openWorld();
    world.singleton(Regions).unlocked[0] = false;
    // A fixed scatter: every 0.25 tiles of a coarse lattice hits cell borders, off-map rows and columns included.
    let seed = 12345;
    const next = (): number => {
      seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
      return seed / 2 ** 32;
    };
    const map = world.singleton(GameMap);
    for (let i = 0; i < 400; i++) {
      const x = Math.round((next() * (map.width + 8) - 4) * 4) / 4;
      const y = Math.round((next() * (map.height + 8) - 4) * 4) / 4;
      // Few distinct distances, so ties are common.
      enemyAt(world, x, y, Math.floor(next() * 20));
    }
    for (const [i, [enemy]] of [...world.query(Enemy)].entries()) {
      if (i % 7 === 0) kill(world, enemy);
    }
    const grid = buildEnemyGrid(world);
    for (let q = 0; q < 2000; q++) {
      const from = { x: Math.round(next() * map.width * 2) / 2, y: Math.round(next() * map.height * 2) / 2 };
      const range = [0, 1, 2, C, 4.5, 7.25, 2 * C, 30][q % 8] ?? 1;
      expect(furthestInRange(world, grid, from, range, 'any')).toBe(fullScan(world, from, range));
    }
  });
});

describe('Targeting with the grid', () => {
  it('picks up an enemy that walked into a new cell this tick', () => {
    const world = fieldWorld();
    // The top leg runs east along the field's row 2.5. The tower stands 1.5 tiles past a cell border, range 2.
    const border = Math.ceil((field(3, 0).x) / C) * C;
    const y = field(0, 2.5).y;
    const tower = addTower(world, border + 1.5, y, { range: 2, nextFireTick: Number.MAX_SAFE_INTEGER });
    // One tile west of the border, 2.5 from the tower, walking a tile a tick: on the border, in range, after one tick.
    const enemy = addEnemy(world, border - 1 - field(0, 0).x, 60);
    expect(Math.floor((world.get(enemy, Position)?.x ?? 0) / C)).toBe(border / C - 1);
    step(world);
    expect(world.get(enemy, Position)?.x).toBeCloseTo(border, 9);
    expect(world.get(tower, Tower)?.target).toBe(enemy);
  });

  it('drops an enemy once it has reached the volcano and moves on to the next', () => {
    const world = fieldWorld();
    const end = FIELD_LANE.waypoints.at(-1);
    if (end === undefined) throw new Error('no lane end');
    const tower = addTower(world, end.x + 1, end.y - 1, { range: 3, nextFireTick: Number.MAX_SAFE_INTEGER });
    const leaving = addEnemy(world, FIELD_LANE.length - 0.01, 1.5);
    const next = addEnemy(world, FIELD_LANE.length - 1, 0);
    step(world);
    expect(world.get(tower, Tower)?.target).toBe(leaving);
    expect(world.exists(leaving)).toBe(false);
    step(world);
    expect(world.get(tower, Tower)?.target).toBe(next);
  });
});

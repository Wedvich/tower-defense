import { describe, expect, it } from 'vitest';
import { Enemy, TowerStats } from '../../src/sim/components.ts';
import { ENEMY_TYPES, TOWER_RANGE } from '../../src/sim/config.ts';
import type { MapDef } from '../../src/sim/map/types.ts';
import { grassRegion, useMap } from '../../src/sim/systems/testing.ts';
import {
  createWorld,
  enqueueCommand,
  PathProgress,
  Position,
  Renderable,
  selectEvents,
  selectHud,
  selectMap,
  selectVolcano,
  setupGame,
  step,
  Tower,
  type Entity,
  type Point,
  type World,
} from '../../src/sim/index.ts';

// Two lanes on a one-region test map (#337, design #262 §11 step 7), seed 1. Since the lanes to the crater (#448) only
// the map's first lane is live until the lane schedule (B2 of #439) opens the others, so the second stays dormant: these
// tests pin that, where they pinned the two lanes taking turns before. They run in opposite directions 10 tiles apart,
// so each has its own exit and a tower near one is out of range of the other. Numbers are pinned at b96331a, where the
// starting tower moved a tile west to (3, 12) (#448).
const SEED = 1;
const NORTH = 0;
const SOUTH = 1;
/**
 * Each lane's row: it walks along `y`, in world tiles (the map's one region sits at the origin). `setupGame`'s tower
 * stands at (3.5, 12.5), 4 tiles from the north lane and 6 from the south.
 */
const LANE_Y = { [NORTH]: 8.5, [SOUTH]: 18.5 } as const;
const TWO_LANES: MapDef = {
  regions: [[grassRegion()]],
  start: { x: 0, y: 0 },
  lanes: [
    { waypoints: [{ x: 2, y: LANE_Y[NORTH] }, { x: 18, y: LANE_Y[NORTH] }] },
    { waypoints: [{ x: 18, y: LANE_Y[SOUTH] }, { x: 2, y: LANE_Y[SOUTH] }] },
  ],
};
/** Enemies in waves 1–3: 6, 7 and 8. */
const THREE_WAVES = 21;
/**
 * Wave 3's last spawn is at tick 2821 and a 16-tile lane takes 640 ticks at 1.5 tiles/s, so by here every enemy of the
 * first three waves has died or leaked; wave 4 (from tick 3421) hasn't reached an exit.
 */
const END_TICK = 3_600;

type Outcome = 'leaked' | 'killed' | 'alive';
type Tracked = { entity: Entity; lane: number; assetId: string; last: Point; outcome: Outcome; at: Point | null };

function newTwoLaneGame(): World {
  const world = createWorld({ seed: SEED });
  useMap(world, TWO_LANES);
  setupGame(world);
  return world;
}

function towers(world: World): Entity[] {
  return [...world.query(Tower)].map(([entity]) => entity);
}

/** Steps to `END_TICK`, following every enemy in spawn order from its spawn to its end; the first `THREE_WAVES` are waves 1–3. */
function play(world: World): Tracked[] {
  const tracked = new Map<Entity, Tracked>();
  while (selectHud(world).tick < END_TICK) {
    step(world);
    for (const event of selectEvents(world)) {
      if (event.type !== 'enemyLeaked' && event.type !== 'enemyKilled') continue;
      const enemy = tracked.get(event.entity);
      if (enemy === undefined) continue;
      if (event.type === 'enemyLeaked') Object.assign(enemy, { outcome: 'leaked', at: enemy.last });
      if (event.type === 'enemyKilled') Object.assign(enemy, { outcome: 'killed', at: { x: event.x, y: event.y } });
    }
    for (const [entity, , progress, position, { assetId }] of world.query(Enemy, PathProgress, Position, Renderable)) {
      const known = tracked.get(entity);
      if (known !== undefined) {
        known.last = { x: position.x, y: position.y };
        continue;
      }
      tracked.set(entity, { entity, lane: progress.lane, assetId, last: { x: position.x, y: position.y }, outcome: 'alive', at: null });
    }
  }
  return [...tracked.values()];
}

function meterFill(assetId: string): number {
  const type = Object.values(ENEMY_TYPES).find((row) => row.assetId === assetId);
  if (type === undefined) throw new Error(`no enemy type for ${assetId}`);
  return type.meterFill;
}

function exitOf(world: World, lane: number): Point {
  const exit = selectMap(world).lanes[lane]?.waypoints.at(-1);
  if (exit === undefined) throw new Error(`no lane ${lane}`);
  return exit;
}

function count(enemies: readonly Tracked[], lane: number, outcome: Outcome): number {
  return enemies.filter((enemy) => enemy.lane === lane && enemy.outcome === outcome).length;
}

describe('two lanes, one live (#337, #448)', () => {
  it('has both lanes on the test map, in MapDef order', () => {
    const world = newTwoLaneGame();
    expect(selectMap(world).lanes.map(({ waypoints }) => waypoints)).toEqual(TWO_LANES.lanes.map(({ waypoints }) => waypoints));
  });

  it('puts every enemy of three waves on the first lane, where each leaks at its exit, filling the volcano; the second stays empty', () => {
    const world = newTwoLaneGame();
    for (const tower of towers(world)) world.destroy(tower);

    const enemies = play(world).slice(0, THREE_WAVES);

    expect(enemies).toHaveLength(THREE_WAVES);
    expect(enemies.map(({ lane }) => lane)).toEqual(Array.from({ length: THREE_WAVES }, () => NORTH));
    for (const enemy of enemies) {
      expect(enemy.outcome).toBe('leaked');
      const exit = exitOf(world, enemy.lane);
      // A 1.5 tiles/s walker is at most 0.025 tiles short of the exit on the step before it leaks.
      expect(Math.hypot((enemy.at?.x ?? Infinity) - exit.x, (enemy.at?.y ?? Infinity) - exit.y)).toBeLessThan(0.05);
    }
    const fillAdded = (lane: number): number =>
      enemies.filter((enemy) => enemy.lane === lane).reduce((sum, { assetId }) => sum + meterFill(assetId), 0);
    // Seed 1's brutes in waves 1–3 are spawns 3, 14 and 21 (waves 1, 3 and 3), all on the north lane.
    expect({ north: fillAdded(NORTH), south: fillAdded(SOUTH) }).toEqual({ north: 24, south: 0 });
    // 24 fill: the first eruption used 20 of it.
    const { fill, eruptions } = selectVolcano(world);
    expect({ fill, eruptions, leaks: selectHud(world).leaks }).toEqual({ fill: 24 - 20, eruptions: 1, leaks: THREE_WAVES });
  });

  it('has the tower by the live lane kill only there, and the one by the dormant lane kill nothing', () => {
    const world = newTwoLaneGame();
    const [north] = towers(world);
    if (north === undefined) throw new Error('setupGame made no tower');
    // The player buys a second tower, 2 tiles from the south lane and 8 from the north.
    enqueueCommand(world, { type: 'placeTower', x: 8, y: 16 });
    step(world);
    const south = towers(world).find((tower) => tower !== north);
    if (south === undefined) throw new Error('the second tower was not placed');
    const reach = (tower: Entity, lane: typeof NORTH | typeof SOUTH): number => Math.abs((world.get(tower, Position)?.y ?? Infinity) - LANE_Y[lane]);
    expect([reach(north, NORTH), reach(north, SOUTH), reach(south, SOUTH), reach(south, NORTH)]).toEqual([4, 6, 2, 8]);
    expect(TOWER_RANGE).toBeGreaterThan(4);
    expect(TOWER_RANGE).toBeLessThan(6);

    const all = play(world);
    const enemies = all.slice(0, THREE_WAVES);

    for (const enemy of all.filter(({ outcome }) => outcome === 'killed')) {
      expect(enemy.at?.y).toBeCloseTo(enemy.lane === NORTH ? LANE_Y[NORTH] : LANE_Y[SOUTH], 5);
    }
    expect(all.filter(({ lane }) => lane === SOUTH)).toEqual([]);
    const kills = (tower: Entity): number => world.get(tower, TowerStats)?.kills ?? -1;
    expect(kills(south)).toBe(0);
    expect({ north: kills(north), south: kills(south) }).toEqual({
      north: count(all, NORTH, 'killed'),
      south: count(all, SOUTH, 'killed'),
    });
    expect({
      north: { killed: count(enemies, NORTH, 'killed'), leaked: count(enemies, NORTH, 'leaked') },
      south: { killed: count(enemies, SOUTH, 'killed'), leaked: count(enemies, SOUTH, 'leaked') },
    }).toEqual({ north: { killed: 6, leaked: 15 }, south: { killed: 0, leaked: 0 } });
    const leakedCost = all.filter(({ outcome }) => outcome === 'leaked').reduce((sum, { assetId }) => sum + meterFill(assetId), 0);
    const { fill, eruptions } = selectVolcano(world);
    expect({ leakedCost, fill, eruptions }).toEqual({ leakedCost: 18, fill: 18, eruptions: 0 });
  });
});

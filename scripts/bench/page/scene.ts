/**
 * What the bench's scenarios share: the scenario shape, the enemy builder and the kill/leak guard. Each scenario module
 * (`stress.ts`, `bigmap.ts`) exports one `Scenario`, which `bench.ts` drives.
 */
import { Selectable } from '../../../src/sim/components.ts';
import type { EnemyType } from '../../../src/sim/config.ts';
import type { Entity, World } from '../../../src/sim/ecs/world.ts';
import type { GameEvent } from '../../../src/sim/events.ts';
import type { Point } from '../../../src/sim/index.ts';
import { GameMap } from '../../../src/sim/singletons.ts';
import { addEnemyComponents } from '../../../src/sim/utils/enemy.ts';
import { pathTiles, type PathGeometry } from '../../../src/sim/utils/path.ts';
import { checkPlacement } from '../../../src/sim/utils/placement.ts';
import { addTowerComponents } from '../../../src/sim/utils/tower.ts';

/** A lane enemies walk: its index into `GameMap.lanes` and its path. */
export interface Lane {
  readonly index: number;
  readonly geometry: PathGeometry;
}

/** Enemies that left the field during a timed span, by way out. */
export interface Flow {
  readonly kills: number;
  readonly leaks: number;
}

export interface Scenario {
  readonly name: string;
  readonly params: { readonly seed: number };
  /** A fresh, unprimed world. */
  create(seed?: number): World;
  /** One sim step plus top-up: the unit the sim bench times. */
  step(world: World): void;
  /** Replaces the enemies `events` says left the field; returns how many it added. */
  topUp(world: World, events: readonly GameEvent[]): number;
  assertFlow(flow: Flow): void;
}

/**
 * Adds an enemy `distance` tiles along `lane` with the sim's own builder, so it gets every component `Spawn` gives one (#218: a hand-built enemy
 * without `LeakCost` never leaked).
 */
export function addEnemy(world: World, lane: Lane, type: EnemyType, distance: number): Entity {
  const entity = world.create();
  addEnemyComponents((def, data) => world.add(entity, def, data), world, lane.index, type, distance);
  return entity;
}

/**
 * How far from its lane a scene's tower may stand, as the squared distance between tile centres to the lane's nearest
 * tile: 1 or 2 is the ring around the lane, 4 and 5 the ring outside it. Both rings are in range of the lane.
 */
export const TOWER_REACH = 5;

/**
 * Where `count` towers go along `lane`: the tiles within `TOWER_REACH` of it that take a tower now, ordered along it,
 * then `count` of them picked evenly along that order, so fire covers the whole lane. Derived from the lane rather than
 * listed (#448), so a scene follows the map. Other lanes, the crater and towers already built refuse placement and drop
 * out like trees and deposits. Throws if fewer than `count` fit.
 */
export function towerTilesAlong(world: World, lane: Lane, count: number, scenario: string): Point[] {
  const map = world.singleton(GameMap);
  const laneTiles = pathTiles(lane.geometry.waypoints);
  const near: { tile: Point; along: number }[] = [];
  for (let y = 0; y < map.height; y++) {
    for (let x = 0; x < map.width; x++) {
      let along = -1;
      let nearest = Infinity;
      for (const [i, t] of laneTiles.entries()) {
        const d = (t.x - x) ** 2 + (t.y - y) ** 2;
        if (d < nearest) [nearest, along] = [d, i];
      }
      if (nearest === 0 || nearest > TOWER_REACH) continue;
      const check = checkPlacement(world, { x, y });
      // `gold` is the build budget, which setup bypasses.
      if (!check.ok && check.reason !== 'gold') continue;
      near.push({ tile: { x, y }, along });
    }
  }
  near.sort((a, b) => a.along - b.along || a.tile.y - b.tile.y || a.tile.x - b.tile.x);
  if (near.length < count) throw new Error(`${scenario}: only ${near.length} of ${count} tower tiles fit by lane ${lane.index}`);
  const picked: Point[] = [];
  for (let i = 0; i < count; i++) {
    const entry = near[Math.floor((i * near.length) / count)];
    if (entry !== undefined) picked.push(entry.tile);
  }
  return picked;
}

/** Builds a selectable tower on `tile` with the sim's own builder, bypassing the build budget as setup does. */
export function addTower(world: World, tile: Point): void {
  const tower = world.create();
  addTowerComponents((def, data) => world.add(tower, def, data), tile);
  world.add(tower, Selectable, {});
}

/**
 * Smallest share of the enemies leaving the field that each way out (kill, leak) must take. The stress scene runs
 * ~70/30; with the leak path broken (#218) it read 165 kills to 1 leak, the one from an enemy `Spawn` built itself, so a
 * plain "above zero" check would have passed it.
 */
const MIN_SHARE = 0.1;

/**
 * Throws unless both ways an enemy leaves the field ran during a timed span. If either stops (an enemy built without a
 * component its system needs, #218), enemies pile up, top-up stops replacing them and the bench times a different
 * scene without any other sign.
 */
export function assertFlow(scenario: string, { kills, leaks }: Flow): void {
  const floor = MIN_SHARE * (kills + leaks);
  if (kills > 0 && leaks > 0 && kills >= floor && leaks >= floor) return;
  throw new Error(`${scenario} scene broken: ${kills} kills and ${leaks} leaks in the timed ticks; each must be at least ${MIN_SHARE * 100}% of both (#218)`);
}

/** Counts the enemies `events` says were killed or leaked: the ones top-up replaces. */
export function leftField(events: readonly GameEvent[]): number {
  let n = 0;
  for (const event of events) if (event.type === 'enemyKilled' || event.type === 'enemyLeaked') n++;
  return n;
}

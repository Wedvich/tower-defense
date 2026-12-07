import { Armour, Enemy, PathProgress, Position, StatusEffects, type PositionData } from '../components.ts';
import type { Entity, World, WorldReader } from '../ecs/world.ts';
import { GameMap, Time } from '../singletons.ts';
import { isDead } from './damage.ts';
import { hypot } from './detMath.ts';
import { inFog } from './regions.ts';
import { isActive } from './status.ts';

/** Which enemies `furthestInRange` may pick: `any`, or only those with `uncorrodedArmour` (`hasUncorrodedArmour`). */
export type TargetFilter = 'any' | 'uncorrodedArmour';

/**
 * Side of a grid cell, in tiles. About a tower's range (`TOWER_RANGE` 4.5): a range-4.5 query then reads 3×3 cells,
 * a few dozen enemies on the big map instead of all ~400. Smaller cells read fewer enemies but more cells.
 */
export const ENEMY_GRID_CELL = 4;

/**
 * Padding on a query's bounds, in tiles. `hypot` can round an enemy just past `range` along one axis down to exactly
 * `range`, and `x ± range` rounds too, so without it such an enemy on a cell border could fall in a cell the query skips.
 */
const QUERY_PAD = 1e-6;

/**
 * This tick's enemies on a lane, bucketed by cell. Whether one is dead or in the fog is left to `furthestInRange`,
 * which asks only of the few near a tower that would beat its best so far, not of every enemy. Built from scratch
 * each time and never kept, so it holds no state between ticks (ECS rules 1–2) and can't go stale when enemies move,
 * die or leak. Cells are linked lists in flat arrays: `head[cell]` is a cell's first candidate (−1 for none), `next[i]`
 * the one after candidate `i`. Positions off the map go in the nearest edge cell.
 */
export type EnemyGrid = {
  readonly columns: number;
  readonly rows: number;
  readonly head: Int32Array;
  readonly next: Int32Array;
  readonly entity: readonly Entity[];
  /** Each candidate's live `Position`: read in the same tick only. */
  readonly position: readonly PositionData[];
  /** Each candidate's `PathProgress.distance`. */
  readonly distance: readonly number[];
};

export function buildEnemyGrid(world: World): EnemyGrid {
  const map = world.singleton(GameMap);
  const columns = Math.max(1, Math.ceil(map.width / ENEMY_GRID_CELL));
  const rows = Math.max(1, Math.ceil(map.height / ENEMY_GRID_CELL));
  const entity: Entity[] = [];
  const positions: PositionData[] = [];
  const distance: number[] = [];
  const cells: number[] = [];
  for (const [enemy, , position, progress] of world.query(Enemy, Position, PathProgress)) {
    entity.push(enemy);
    positions.push(position);
    distance.push(progress.distance);
    cells.push(cellRow(position.y, rows) * columns + cellColumn(position.x, columns));
  }
  const head = new Int32Array(columns * rows).fill(-1);
  const next = new Int32Array(entity.length);
  for (let i = 0; i < cells.length; i++) {
    const cell = cells[i] ?? 0;
    next[i] = head[cell] ?? -1;
    head[cell] = i;
  }
  return { columns, rows, head, next, entity, position: positions, distance };
}

/**
 * The candidate within `range` of `from` (`hypot`, inclusive) furthest along its lane that passes `filter`; ties go to
 * the lowest entity id. Dead enemies and enemies in the fog don't count. Null with none. Reads only the cells the
 * range's bounding square touches, and tests the filter last, only on a candidate that would otherwise win.
 * `world` must be the one `grid` was built from, this tick.
 */
export function furthestInRange(
  world: World,
  grid: EnemyGrid,
  from: PositionData,
  range: number,
  filter: TargetFilter,
): Entity | null {
  const { columns, rows, head, next, entity, position, distance } = grid;
  const minColumn = cellColumn(from.x - range - QUERY_PAD, columns);
  const maxColumn = cellColumn(from.x + range + QUERY_PAD, columns);
  const minRow = cellRow(from.y - range - QUERY_PAD, rows);
  const maxRow = cellRow(from.y + range + QUERY_PAD, rows);
  let best: Entity | null = null;
  let bestDistance = -Infinity;
  for (let row = minRow; row <= maxRow; row++) {
    for (let column = minColumn; column <= maxColumn; column++) {
      for (let i = head[row * columns + column] ?? -1; i !== -1; i = next[i] ?? -1) {
        const candidate = entity[i] ?? 0;
        const along = distance[i] ?? -Infinity;
        if (along < bestDistance || (along === bestDistance && (best === null || candidate > best))) continue;
        const at = position[i];
        if (at === undefined || hypot(at.x - from.x, at.y - from.y) > range || isDead(world, candidate) || inFog(world, at)) continue;
        if (filter === 'uncorrodedArmour' && !hasUncorrodedArmour(world, candidate)) continue;
        best = candidate;
        bestDistance = along;
      }
    }
  }
  return best;
}

/** Whether an enemy has armour left and isn't corroded: what an `uncorrodedArmourFirst` tower looks for. */
export function hasUncorrodedArmour(world: WorldReader, entity: Entity): boolean {
  const armour = world.get(entity, Armour);
  if (armour === undefined || armour.current <= 0) return false;
  const effects = world.get(entity, StatusEffects);
  return effects === undefined || !isActive(effects.corroded, world.singleton(Time).tick);
}

function cellColumn(x: number, columns: number): number {
  return clamp(Math.floor(x / ENEMY_GRID_CELL), columns);
}

function cellRow(y: number, rows: number): number {
  return clamp(Math.floor(y / ENEMY_GRID_CELL), rows);
}

function clamp(cell: number, count: number): number {
  return cell < 0 ? 0 : cell >= count ? count - 1 : cell;
}

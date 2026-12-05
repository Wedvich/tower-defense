import { Enemy, PathProgress, Position, type PositionData } from '../components.ts';
import type { Entity, World } from '../ecs/world.ts';
import { GameMap } from '../singletons.ts';
import { isDead } from './damage.ts';
import { hypot } from './detMath.ts';
import { inFog } from './regions.ts';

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
 * The enemies a tower can pick this tick, bucketed by cell: alive, out of the fog and on a lane. Built from scratch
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
  readonly x: readonly number[];
  readonly y: readonly number[];
  /** Each candidate's `PathProgress.distance`. */
  readonly distance: readonly number[];
};

export function buildEnemyGrid(world: World): EnemyGrid {
  const map = world.singleton(GameMap);
  const columns = Math.max(1, Math.ceil(map.width / ENEMY_GRID_CELL));
  const rows = Math.max(1, Math.ceil(map.height / ENEMY_GRID_CELL));
  const entity: Entity[] = [];
  const x: number[] = [];
  const y: number[] = [];
  const distance: number[] = [];
  const cells: number[] = [];
  for (const [enemy, , position, progress] of world.query(Enemy, Position, PathProgress)) {
    if (isDead(world, enemy) || inFog(world, position)) continue;
    entity.push(enemy);
    x.push(position.x);
    y.push(position.y);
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
  return { columns, rows, head, next, entity, x, y, distance };
}

/**
 * The candidate within `range` of `from` (`hypot`, inclusive) furthest along its lane; ties go to the lowest entity id.
 * Null with none. Reads only the cells the range's bounding square touches.
 */
export function furthestInRange(grid: EnemyGrid, from: PositionData, range: number): Entity | null {
  const { columns, rows, head, next, entity, x, y, distance } = grid;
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
        if (hypot((x[i] ?? 0) - from.x, (y[i] ?? 0) - from.y) > range) continue;
        best = candidate;
        bestDistance = along;
      }
    }
  }
  return best;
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

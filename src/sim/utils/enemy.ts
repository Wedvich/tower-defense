import { Body, Bounty, Enemy, Facing, Health, LeakCost, PathProgress, Position, PreviousFacing, PreviousPosition, Renderable, Selectable, Speed } from '../components.ts';
import type { EnemyType } from '../config.ts';
import type { AddComponent } from '../ecs/world.ts';
import type { PathGeometry } from './path.ts';
import { samplePath } from './path.ts';

/**
 * Adds an enemy of `type` standing `distance` tiles along `path`. `Spawn`, the test helpers and the perf bench all build
 * enemies with it, so a per-type component (`LeakCost`, `Bounty`) is added in one place and none of them can miss it.
 */
export function addEnemyComponents(add: AddComponent, path: PathGeometry, type: EnemyType, distance: number): void {
  const { x, y, angle } = samplePath(path, distance);
  add(Enemy, { type: type.name });
  add(Position, { x, y });
  add(PreviousPosition, { x, y });
  add(Facing, { angle });
  add(PreviousFacing, { angle });
  add(Health, { current: type.health, max: type.health });
  add(PathProgress, { distance });
  add(Speed, { tilesPerSecond: type.tilesPerSecond });
  add(LeakCost, { lives: type.livesPerLeak });
  add(Bounty, { gold: type.bounty });
  add(Body, { radius: type.hitRadius });
  add(Renderable, { assetId: type.assetId });
  add(Selectable, {});
}

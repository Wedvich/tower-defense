import { Armour, Body, Bounty, Enemy, Facing, Health, LeakCost, PathProgress, Position, PreviousFacing, PreviousPosition, Renderable, Selectable, Speed, StatusEffects } from '../components.ts';
import type { EnemyType } from '../config.ts';
import type { AddComponent, WorldReader } from '../ecs/world.ts';
import { laneSample } from './lane.ts';
import { inactiveStatus } from './status.ts';

/**
 * Adds an enemy of `type` standing `distance` tiles along lane `lane` of `world`'s map. `Spawn`, the test helpers and the perf bench all build
 * enemies with it, so a per-type component (`LeakCost`, `Bounty`) is added in one place and none of them can miss it.
 */
export function addEnemyComponents(add: AddComponent, world: WorldReader, lane: number, type: EnemyType, distance: number): void {
  const { x, y, angle } = laneSample(world, lane, distance);
  add(Enemy, { type: type.name });
  add(Position, { x, y });
  add(PreviousPosition, { x, y });
  add(Facing, { angle });
  add(PreviousFacing, { angle });
  add(Health, { current: type.health, max: type.health });
  if (type.armour > 0) add(Armour, { current: type.armour, max: type.armour });
  add(StatusEffects, { corroded: inactiveStatus() });
  add(PathProgress, { lane, distance });
  add(Speed, { tilesPerSecond: type.tilesPerSecond });
  add(LeakCost, { fill: type.meterFill });
  add(Bounty, { gold: type.bounty });
  add(Body, { radius: type.hitRadius });
  add(Renderable, { assetId: type.assetId });
  add(Selectable, {});
}

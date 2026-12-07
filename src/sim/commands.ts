import type { TowerTierId, TowerTypeName } from './config.ts';
import type { Entity, World } from './ecs/world.ts';
import { Commands } from './singletons.ts';

/**
 * Player intents. The UI's only way to change the simulation. A command that acts on an entity names it.
 * No command means "the selected one", so a replay never depends on the selection. `select` with null deselects.
 * `placeTower` takes integer tile coordinates; the tower stands at the tile's centre. It builds its `tower` type, basic
 * when absent, at the type's base tier. `cancelTower` removes a pending
 * tower (placed, landing not started) and gives the build back; it's ignored for any other entity. `placeMine` builds a
 * gold mine on a free gold deposit's integer tile at once; there is no pending mine to cancel. `callWave` starts the next
 * wave on the next tick from the current wave's last spawn on, enemies still on the field or not, and pays
 * `callWaveReward` (`utils/wave.ts`) into the player's gold; it's ignored while a wave is spawning. `unlockRegion` buys
 * `region` (an index into `GameMap.regions`) if it is locked, next to an unlocked region and affordable; it's ignored
 * otherwise. `upgradeTower` upgrades tower `entity` to tier `to` at once if `checkUpgrade` (`utils/tower.ts`) allows it,
 * and is ignored otherwise.
 */
export type Command =
  | { type: 'togglePause' }
  | { type: 'setSpeed'; speed: number }
  | { type: 'select'; entity: Entity | null }
  | { type: 'placeTower'; x: number; y: number; tower?: TowerTypeName }
  | { type: 'placeMine'; x: number; y: number }
  | { type: 'cancelTower'; entity: Entity }
  | { type: 'callWave' }
  | { type: 'unlockRegion'; region: number }
  | { type: 'upgradeTower'; entity: Entity; to: TowerTierId };

/** Queues a command; `ApplyCommands` handles it in the next step, paused or not. */
export function enqueueCommand(world: World, command: Command): void {
  world.singleton(Commands).queue.push(command);
}

export type PlaceMineCommand = Extract<Command, { type: 'placeMine' }>;

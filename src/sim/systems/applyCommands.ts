import { GAME_SPEEDS, type GameSpeed, type Point } from '../config.ts';
import { defineSystem, type Entity } from '../ecs/world.ts';
import { Commands, Selection, Time } from '../singletons.ts';
import { emitEvent } from '../utils/events.ts';
import { cancelTower, placeMine, placeTower } from '../utils/placement.ts';
import { unlockRegion } from '../utils/regions.ts';
import { isSelectable } from '../utils/selection.ts';
import { upgradeTower } from '../utils/tower.ts';
import { callWave } from '../utils/wave.ts';

function isGameSpeed(speed: number): speed is GameSpeed {
  return GAME_SPEEDS.some((allowed) => allowed === speed);
}

/** Drains the command queue in the order commands were enqueued. */
export const ApplyCommands = defineSystem('ApplyCommands', (world) => {
  const commands = world.singleton(Commands);
  const time = world.singleton(Time);
  // The destroy is deferred, so a repeated cancelTower in this step would still see the tower and refund it twice.
  const cancelled = new Set<Entity>();
  // Likewise the spawn: a second placeTower or placeMine on the same tile in this step wouldn't see the first building.
  const placed: Point[] = [];

  for (const command of commands.queue) {
    switch (command.type) {
      case 'togglePause':
        time.paused = !time.paused;
        emitEvent(world, { type: 'pauseChanged', paused: time.paused, tick: time.tick });
        break;
      case 'setSpeed':
        if (!isGameSpeed(command.speed) || command.speed === time.speed) break;
        time.speed = command.speed;
        emitEvent(world, { type: 'speedChanged', speed: time.speed, tick: time.tick });
        break;
      case 'select':
        if (command.entity !== null && !isSelectable(world, command.entity)) break;
        world.singleton(Selection).entity = command.entity;
        break;
      case 'placeTower':
        placeTower(world, { x: command.x, y: command.y }, placed, command.tower);
        break;
      case 'placeMine':
        placeMine(world, { x: command.x, y: command.y }, placed);
        break;
      case 'cancelTower':
        if (cancelled.has(command.entity)) break;
        if (cancelTower(world, command.entity)) cancelled.add(command.entity);
        break;
      case 'callWave':
        callWave(world);
        break;
      case 'unlockRegion':
        unlockRegion(world, command.region);
        break;
      case 'upgradeTower':
        upgradeTower(world, command.entity, command.to);
        break;
    }
  }
  commands.queue.length = 0;
});

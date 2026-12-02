import { describe, expect, it } from 'vitest';
import { enqueueCommand } from './commands.ts';
import { MINE_COST, type Point } from './config.ts';
import type { World } from './ecs/world.ts';
import { selectBuildSites } from './selectors.ts';
import { setupGame } from './setup.ts';
import { Build } from './singletons.ts';
import { START_DEPOSITS, START_TOWER_TILE } from './systems/testing.ts';
import { addDepositComponents } from './utils/mine.ts';
import { createWorld, step } from './world.ts';

const [START] = START_DEPOSITS;
if (START === undefined) throw new Error('the start region has no deposit');
/** Grass in the start region, clear of the lane, the tower and the map's deposit. */
const EXTRA: Point = { x: START_TOWER_TILE.x + 2, y: START_TOWER_TILE.y + 2 };

function game(): World {
  const world = createWorld({ seed: 1 });
  setupGame(world);
  return world;
}

function addDeposit(world: World, tile: Point): void {
  world.deferred.spawn((_, add) => addDepositComponents(add, 'gold', tile));
  step(world);
}

describe('selectBuildSites', () => {
  it("lists every free deposit for a mine, in creation order, and nothing for a tower", () => {
    const world = game();
    expect(selectBuildSites(world, 'mine')).toEqual([START.tile]);

    addDeposit(world, EXTRA);

    expect(selectBuildSites(world, 'mine')).toEqual([START.tile, EXTRA]);
    expect(selectBuildSites(world, 'tower')).toEqual([]);
  });

  it('drops a deposit once a mine is placed on it', () => {
    const world = game();
    addDeposit(world, EXTRA);

    enqueueCommand(world, { type: 'placeMine', x: START.tile.x, y: START.tile.y });
    step(world);

    expect(selectBuildSites(world, 'mine')).toEqual([EXTRA]);
  });

  it("lists nothing while a mine can't be afforded, since placing it there would fail", () => {
    const world = game();
    world.singleton(Build).gold = MINE_COST - 1;
    expect(selectBuildSites(world, 'mine')).toEqual([]);

    world.singleton(Build).gold = MINE_COST;
    expect(selectBuildSites(world, 'mine')).toEqual([START.tile]);
  });
});

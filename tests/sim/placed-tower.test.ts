import { describe, expect, it } from 'vitest';
import { Projectile, Tower } from '../../src/sim/components.ts';
import { Spawner, Time } from '../../src/sim/singletons.ts';
import {
  createWorld,
  enqueueCommand,
  selectBuild,
  selectHud,
  serialize,
  setupGame,
  step,
  type World,
} from '../../src/sim/index.ts';

// Acceptance criteria from #98, seed 1: a tower the player places is the starting tower in every way that plays.
const SEED = 1;
const TEN_MINUTES = 36_000;

/** The whole world but the build count, which is the one thing placing is meant to change. */
function playState(world: World): string {
  return JSON.stringify(world, (key: string, value: unknown) => (key === 'Build' ? undefined : value));
}

/** The default game, held paused for the same two steps the placed world spends building its tower. */
function startingTowerGame(): World {
  const world = createWorld({ seed: SEED });
  setupGame(world);
  world.singleton(Time).paused = true;
  step(world);
  enqueueCommand(world, { type: 'togglePause' });
  step(world);
  return world;
}

/** The default game without its tower, where the player builds one on the starting tower's tile while paused. */
function placedTowerGame(): World {
  const world = createWorld({ seed: SEED });
  world.singleton(Spawner).nextSpawnTick = world.singleton(Time).tick + 1;
  world.singleton(Time).paused = true;
  enqueueCommand(world, { type: 'placeTower', x: 6, y: 6 });
  step(world);
  enqueueCommand(world, { type: 'togglePause' });
  step(world);
  return world;
}

describe('a placed tower', () => {
  it('plays exactly like the starting tower over 10 minutes of seed 1, aiming and firing ballistic shots', () => {
    const starting = startingTowerGame();
    const placed = placedTowerGame();
    expect(selectBuild(placed).towersLeft).toBe(0);
    expect(serialize(placed)).not.toBe(serialize(starting));

    let shots = 0;
    let aimed = 0;
    for (let tick = 0; tick < TEN_MINUTES; tick++) {
      step(starting);
      step(placed);
      // Compare the whole world often enough to name the tick a drift starts on, cheaply enough for 10 minutes.
      if (tick % 60 === 0) expect(playState(placed), `tick ${tick}`).toBe(playState(starting));
      shots += [...placed.query(Projectile)].length;
      aimed += [...placed.query(Tower)].filter(([, tower]) => tower.aim !== null).length;
    }

    expect(playState(placed)).toBe(playState(starting));
    expect(shots).toBeGreaterThan(0);
    expect(aimed).toBeGreaterThan(0);
    expect(selectHud(placed).kills).toBeGreaterThan(0);
  });
});

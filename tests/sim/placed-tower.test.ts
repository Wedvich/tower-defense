import { describe, expect, it } from 'vitest';
import { Projectile, Tower } from '../../src/sim/components.ts';
import { STARTING_GOLD, TOWER_COST, TOWER_LANDING_TICKS } from '../../src/sim/config.ts';
import { Spawner, Time } from '../../src/sim/singletons.ts';
import { addDepositComponents } from '../../src/sim/utils/mine.ts';
import {
  createWorld,
  enqueueCommand,
  selectBuild,
  selectEvents,
  selectHud,
  serialize,
  setupGame,
  step,
  type World,
} from '../../src/sim/index.ts';
import { field, mapDeposits } from './startMap.ts';
import { LONG_TEST_TIMEOUT_MS } from '../support/timeouts.ts';

// Acceptance criteria from #98, seed 1: a tower the player places is the starting tower in every way that plays,
// once it has landed (#99). The loop's first step is the first running one, so the placed tower lands on step
// TOWER_LANDING_TICKS, counting from 0, and is an ordinary tower from the step after.
const SEED = 1;
/** Gold left once the starting budget has bought a tower. */
const SPENT = STARTING_GOLD - TOWER_COST;
const TEN_MINUTES = 36_000;
const LANDED_FROM = TOWER_LANDING_TICKS + 1;

/**
 * The whole world but the build count, which is the one thing placing is meant to change, and the `Starter` tag, which
 * only names the tower the game started with (#596). Drops both from the snapshot instead of using a `JSON.stringify` replacer: a replacer runs for every key of the map, and this
 * runs ~700 times per world, which made the test slow enough to time out under load (#350).
 */
function playState(world: World): string {
  const snapshot = world.toJSON();
  const { components, singletons } = snapshot;
  if (singletons === undefined || singletons === null || typeof singletons !== 'object' || Array.isArray(singletons)) {
    throw new Error('world snapshot has no singletons object');
  }
  if (components === undefined || components === null || typeof components !== 'object' || Array.isArray(components)) {
    throw new Error('world snapshot has no components object');
  }
  const played = Object.fromEntries(Object.entries(singletons).filter(([name]) => name !== 'Build'));
  const tagged = Object.fromEntries(Object.entries(components).filter(([name]) => name !== 'Starter'));
  return JSON.stringify({ ...snapshot, components: tagged, singletons: played });
}

/**
 * `playState` without what landing is meant to change: `Landing`, the late `Selectable` and `towerLanded`, nor the
 * `Starter` tag. Comparing
 * this through the drop proves the drop changes nothing else; in particular the starting tower doesn't aim or fire
 * during it, which would make the two games differ in a way skipping the window would hide.
 */
function playStateIgnoringLanding(world: World): string {
  return JSON.stringify(world, (key: string, value: unknown) => {
    if (key === 'Build' || key === 'Landing' || key === 'Selectable' || key === 'Starter') return undefined;
    if (key === 'list' && Array.isArray(value)) {
      return value.filter((event: unknown) => !(typeof event === 'object' && event !== null && 'type' in event && event.type === 'towerLanded'));
    }
    return value;
  });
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

/**
 * The default game without its tower, where the player builds one on the starting tower's tile while paused. The
 * deposits are created after the tower spawns, so entity ids match `setupGame`'s (tower first, then deposits), and
 * through the same helper `setupGame` uses, so they can't drift from the real ones.
 */
function placedTowerGame(): World {
  const world = createWorld({ seed: SEED });
  world.singleton(Spawner).nextSpawnTick = world.singleton(Time).tick + 1;
  world.singleton(Time).paused = true;
  enqueueCommand(world, { type: 'placeTower', ...field(world, { x: 3, y: 12 }) });
  step(world);
  for (const { resource, tile } of mapDeposits(world)) {
    const deposit = world.create();
    addDepositComponents((def, data) => world.add(deposit, def, data), resource, tile);
  }
  enqueueCommand(world, { type: 'togglePause' });
  step(world);
  return world;
}

describe('a placed tower', () => {
  it('plays exactly like the starting tower over 10 minutes of seed 1 once landed, aiming and firing ballistic shots', () => {
    const starting = startingTowerGame();
    const placed = placedTowerGame();
    expect(selectBuild(placed).gold).toBe(SPENT);
    expect(serialize(placed)).not.toBe(serialize(starting));

    let shots = 0;
    let aimed = 0;
    let landings = 0;
    for (let tick = 0; tick < TEN_MINUTES; tick++) {
      step(starting);
      step(placed);
      for (const event of selectEvents(placed)) {
        if (event.type !== 'towerLanded') continue;
        landings += 1;
        expect(tick, 'lands on the last step of the drop').toBe(TOWER_LANDING_TICKS);
      }
      if (tick < LANDED_FROM) {
        expect(playStateIgnoringLanding(placed), `tick ${tick}, landing`).toBe(playStateIgnoringLanding(starting));
        continue;
      }
      // Every step for the first second after landing, then often enough to name the tick a drift starts on,
      // cheaply enough for 10 minutes.
      if (tick < LANDED_FROM + 60 || tick % 60 === 0) {
        expect(playState(placed), `tick ${tick}`).toBe(playState(starting));
      }
      shots += [...placed.query(Projectile)].length;
      aimed += [...placed.query(Tower)].filter(([, tower]) => tower.aim !== null).length;
    }

    expect(playState(placed)).toBe(playState(starting));
    expect(landings).toBe(1);
    expect(shots).toBeGreaterThan(0);
    expect(aimed).toBeGreaterThan(0);
    expect(selectHud(placed).kills).toBeGreaterThan(0);
  }, LONG_TEST_TIMEOUT_MS);
});

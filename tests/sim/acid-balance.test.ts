import { describe, expect, it } from 'vitest';
import { Build } from '../../src/sim/singletons.ts';
import {
  Armour,
  createWorld,
  enqueueCommand,
  Enemy,
  Health,
  PathProgress,
  Position,
  selectBuild,
  selectEvents,
  selectHud,
  setupGame,
  step,
  Tower,
  type Entity,
  type Point,
  type TowerTypeName,
  type World,
} from '../../src/sim/index.ts';
import { field } from './startMap.ts';
import { LONG_TEST_TIMEOUT_MS } from '../support/timeouts.ts';

// The acid tower's balance (#655), from §6 of #640's Revision 3: seed 1, no calls, waves 1–40, a new game with the
// start region unlocked and every other region in the fog. Towers stand on the west lane's kink, as in
// `upgrade-balance.test.ts`: the starter on the start region's (3, 12), the second on (1, 12) and the third on (5, 12).
// Every tower is bought with `placeTower` from exactly the gold it costs. The metric is #615's: what leaked off the west
// lane (lane 0), a brute counting its health + 2 × armour left at the end of the step before it leaked.
//
// Pinned at 3c869f8, where the real code gives the design's numbers exactly (health to 2 places; the design rounded
// the acid row's 410.37 to 410):
//   third tower a basic:  19 brutes, 835 health, first leak wave 20
//   third tower an acid:  16 brutes, 410 health, first leak wave 23
//   second tower:          0 grunts as a basic, 41 as an acid tower
// The pins say where balance stands; the relations are what make the acid tower worth building. 410 is 49% of 835,
// too thin a margin to assert "less than half".
const SEED = 1;
const LAST_WAVE = 40;
const WEST_LANE = 0;
const BRUTE_MODEL = 'enemy.brute';
const GRUNT_MODEL = 'enemy.grunt';
const SECOND: Point = { x: 1, y: 12 };
const THIRD: Point = { x: 5, y: 12 };

interface Leaked {
  readonly brutes: number;
  readonly health: number;
  readonly firstWave: number | null;
  readonly grunts: number;
}

/**
 * Seed 1's game with a tower of each `builds` type on its start-region tile, every one bought with `placeTower` from
 * exactly the gold it costs, played until wave `LAST_WAVE` ends: what leaked off the west lane.
 */
function play(builds: readonly { readonly site: Point; readonly tower: TowerTypeName }[]): Leaked {
  const world = createWorld({ seed: SEED });
  setupGame(world);
  world.singleton(Build).gold = builds.reduce((sum, { tower }) => sum + selectBuild(world, 'tower', tower).cost, 0);
  for (const { site, tower } of builds) enqueueCommand(world, { type: 'placeTower', ...field(world, site), tower });
  stepUntilLanded(world, builds.length);
  expect(selectHud(world).gold).toBe(0);
  expect(towerOn(world, builds)).toEqual(builds.map(({ tower }) => tower));

  const seen = new Map<Entity, { readonly lane: number; readonly health: number }>();
  let brutes = 0;
  let health = 0;
  let grunts = 0;
  let firstWave: number | null = null;
  while (selectHud(world).wave <= LAST_WAVE) {
    step(world);
    for (const event of selectEvents(world)) {
      if (event.type !== 'enemyLeaked') continue;
      const enemy = seen.get(event.entity);
      if (enemy?.lane !== WEST_LANE) continue;
      if (event.assetId === GRUNT_MODEL) grunts += 1;
      if (event.assetId !== BRUTE_MODEL) continue;
      brutes += 1;
      health += enemy.health;
      firstWave ??= selectHud(world).wave;
    }
    for (const [entity, , { lane }, { current }] of world.query(Enemy, PathProgress, Health)) {
      seen.set(entity, { lane, health: current + 2 * (world.get(entity, Armour)?.current ?? 0) });
    }
  }
  return { brutes, health: Math.round(health * 100) / 100, firstWave, grunts };
}

function stepUntilLanded(world: World, count: number): void {
  let landed = 0;
  for (let i = 0; i < 600 && landed < count; i++) {
    step(world);
    landed += selectEvents(world).filter((event) => event.type === 'towerLanded').length;
  }
  if (landed < count) throw new Error(`only ${landed} of ${count} towers landed`);
}

/** The type of the tower standing on each build's tile. */
function towerOn(world: World, builds: readonly { readonly site: Point }[]): (TowerTypeName | null)[] {
  return builds.map(({ site }) => {
    const tile = field(world, site);
    const found = [...world.query(Tower, Position)].find(([, , { x, y }]) => Math.floor(x) === tile.x && Math.floor(y) === tile.y);
    return found === undefined ? null : found[1].tier.startsWith('acid') ? 'acid' : 'basic';
  });
}

describe('the acid tower against the brutes (#655, #640 Revision 3 §6)', () => {
  it(
    'as the third tower, leaks less brute health off the west lane than a third basic tower by wave 40',
    () => {
      const basic = play([{ site: SECOND, tower: 'basic' }, { site: THIRD, tower: 'basic' }]);
      const acid = play([{ site: SECOND, tower: 'basic' }, { site: THIRD, tower: 'acid' }]);
      expect({ basic, acid }).toEqual({
        basic: { brutes: 19, health: 835, firstWave: 20, grunts: 0 },
        acid: { brutes: 16, health: 410.37, firstWave: 23, grunts: 0 },
      });
      expect(acid.health).toBeLessThan(basic.health);
    },
    LONG_TEST_TIMEOUT_MS,
  );

  it(
    'as the second tower, lets grunts through where a second basic tower lets none',
    () => {
      const basic = play([{ site: SECOND, tower: 'basic' }]);
      const acid = play([{ site: SECOND, tower: 'acid' }]);
      expect({ basic: basic.grunts, acid: acid.grunts }).toEqual({ basic: 0, acid: 41 });
      expect(basic.grunts).toBe(0);
      expect(acid.grunts).toBeGreaterThan(0);
    },
    LONG_TEST_TIMEOUT_MS,
  );
});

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
  selectEvents,
  selectHud,
  setupGame,
  step,
  Tower,
  type Entity,
  type Point,
  type World,
} from '../../src/sim/index.ts';
import { field } from './startMap.ts';
import { LONG_TEST_TIMEOUT_MS } from '../support/timeouts.ts';

// Tier 2 against the brutes (#615), from §2 of #607's revision: seed 1, no calls, waves 1–40, the start region
// unlocked and every other region in the fog, as a new game. Towers stand on the west lane's kink: the starter on the
// start region's (3, 12) and the others on (1, 12), (5, 12) and (4, 8). The metric is §2's: brutes that leaked off the
// west lane (lane 0), and the health they had left at the end of the step before they did. Since brutes carry armour
// (#645), "health" is health + 2 × armour left: what a basic bolt has to get through, as the 40 health was before. Every
// row below kept its value through that change.
//
// §2 put the third tower on (5, 11), which is the start region's gold deposit: `placeTower` refuses it, so its script
// must have added towers directly. Here every tower is bought with `placeTower` and `upgradeTower`, and the third
// stands on (5, 12), the free tile south of the deposit. On seed 1 that gives §2's four-tower row exactly (13 brutes,
// 335 health); seeds 2 and 3 are within 5 health of it.
//
// Pinned at 8f50bde, tier 2 at range 5.5 (Martin's decision; §2 measured range 6):
//   four tier-1 towers (200 gold):  13 brutes, 335 health leaked, the first in wave 29
//   two tier-2 towers  (220 gold):   8 brutes, 136 health leaked, the first in wave 32 (§2 at range 6: 5 and 70)
// 136 is 41% of 335. Other free tiles beside the deposit leak 270–435 with four tier-1 towers, and (4, 11)'s 270 would
// put the bar at 135, one below tier 2's 136: the margin is thin.
const SEED = 1;
const LAST_WAVE = 40;
const WEST_LANE = 0;
const BRUTE_MODEL = 'enemy.brute';
const STARTER: Point = { x: 3, y: 12 };

interface Leaked {
  readonly brutes: number;
  readonly health: number;
  readonly firstWave: number | null;
}

/**
 * Seed 1's game with towers built on `sites` (start-region tiles) and the towers on `upgrade` raised to tier 2, every
 * one bought with commands from exactly the gold they cost, played until wave `LAST_WAVE` ends: the brutes leaked off
 * the west lane.
 */
function play(sites: readonly Point[], upgrade: readonly Point[]): Leaked {
  const world = createWorld({ seed: SEED });
  setupGame(world);
  world.singleton(Build).gold = 50 * sites.length + 60 * upgrade.length;
  for (const site of sites) enqueueCommand(world, { type: 'placeTower', ...field(world, site) });
  stepUntilLanded(world, sites.length);
  for (const site of upgrade) enqueueCommand(world, { type: 'upgradeTower', entity: towerOn(world, site), to: 'basic.2' });
  step(world);
  expect(selectHud(world).gold).toBe(0);
  expect(towerTiers(world)).toHaveLength(1 + sites.length);
  expect(towerTiers(world).filter((tier) => tier === 'basic.2')).toHaveLength(upgrade.length);

  // Each live enemy's lane and health (with armour counted double) at the end of the last step. A leaked enemy is gone
  // by the end of its leak step.
  const seen = new Map<Entity, { readonly lane: number; readonly health: number }>();
  let brutes = 0;
  let health = 0;
  let firstWave: number | null = null;
  while (selectHud(world).wave <= LAST_WAVE) {
    step(world);
    for (const event of selectEvents(world)) {
      if (event.type !== 'enemyLeaked' || event.assetId !== BRUTE_MODEL) continue;
      const enemy = seen.get(event.entity);
      if (enemy?.lane !== WEST_LANE) continue;
      brutes += 1;
      health += enemy.health;
      firstWave ??= selectHud(world).wave;
    }
    for (const [entity, , { lane }, { current }] of world.query(Enemy, PathProgress, Health)) {
      seen.set(entity, { lane, health: current + 2 * (world.get(entity, Armour)?.current ?? 0) });
    }
  }
  return { brutes, health, firstWave };
}

function stepUntilLanded(world: World, count: number): void {
  let landed = 0;
  for (let i = 0; i < 600 && landed < count; i++) {
    step(world);
    landed += selectEvents(world).filter((event) => event.type === 'towerLanded').length;
  }
  if (landed < count) throw new Error(`only ${landed} of ${count} towers landed`);
}

function towerOn(world: World, site: Point): Entity {
  const tile = field(world, site);
  const found = [...world.query(Tower, Position)].find(([, , { x, y }]) => Math.floor(x) === tile.x && Math.floor(y) === tile.y);
  if (found === undefined) throw new Error(`no tower on ${tile.x}, ${tile.y}`);
  return found[0];
}

function towerTiers(world: World): string[] {
  return [...world.query(Tower)].map(([, { tier }]) => tier);
}

describe('tier 2 against the brutes (#615, #607 revision §2)', () => {
  it(
    'two tier-2 towers leak less than half the brute health four tier-1 towers do by wave 40, under the fog: 136 against 335',
    () => {
      const tier1 = play([{ x: 1, y: 12 }, { x: 5, y: 12 }, { x: 4, y: 8 }], []);
      const tier2 = play([{ x: 1, y: 12 }], [STARTER, { x: 1, y: 12 }]);
      expect({ tier1, tier2 }).toEqual({
        tier1: { brutes: 13, health: 335, firstWave: 29 },
        tier2: { brutes: 8, health: 136, firstWave: 32 },
      });
      expect(tier2.health).toBeLessThan(tier1.health / 2);
    },
    LONG_TEST_TIMEOUT_MS,
  );
});

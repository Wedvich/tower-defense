import { describe, expect, it } from 'vitest';
import { enqueueCommand, type Command } from '../commands.ts';
import { Landing, Renderable, Selectable, Starter, Tower } from '../components.ts';
import {
  TICK_RATE,
  TOWER_COST,
  TOWER_DAMAGE,
  TOWER_FIRE_INTERVAL_TICKS,
  TOWER_LANDING_TICKS,
  TOWER_RANGE,
  TOWER_TIERS,
  TOWER_TYPES,
  type TowerTierId,
} from '../config.ts';
import type { Entity, World } from '../ecs/world.ts';
import type { GameEvent } from '../events.ts';
import { selectEvents, selectSelection, type UpgradeView } from '../selectors.ts';
import { setupGame } from '../setup.ts';
import { Build, Time, Unlocks } from '../singletons.ts';
import { field, fieldWorld, START_TOWER_TILE, startDeposit, stepN } from '../systems/testing.ts';
import { createWorld, step } from '../world.ts';
import { BUILDS } from './placement.ts';
import { addTowerComponents, BASIC_TOWER, checkUpgrade, tierStats } from './tower.ts';

describe('tierStats', () => {
  it("gives tier 1 today's tower numbers, so building a tower plays as before", () => {
    expect(tierStats('basic')).toEqual({
      damage: TOWER_DAMAGE,
      fireIntervalTicks: TOWER_FIRE_INTERVAL_TICKS,
      onHit: null,
      range: TOWER_RANGE,
      targeting: 'furthest',
      projectileAssetId: 'projectile.bolt',
    });
  });

  it('gives tier 2 double damage and more reach at the same fire interval (#607)', () => {
    expect(tierStats('basic.2')).toEqual({
      damage: 10,
      fireIntervalTicks: TOWER_FIRE_INTERVAL_TICKS,
      onHit: null,
      range: 5.5,
      targeting: 'furthest',
      projectileAssetId: 'projectile.bolt',
    });
  });

  it('gives the acid tiers 2 and 3 damage once a second, corroding for 4 s at 16 a second, uncorroded armour first (#647)', () => {
    const acid = {
      fireIntervalTicks: TICK_RATE,
      onHit: { status: 'corroded', ticks: 4 * TICK_RATE, strength: 16 },
      targeting: 'uncorrodedArmourFirst',
      projectileAssetId: 'projectile.acid',
    };
    expect(tierStats('acid')).toEqual({ ...acid, damage: 2, range: TOWER_RANGE });
    expect(tierStats('acid.2')).toEqual({ ...acid, damage: 3, range: 5.5 });
  });

  it('is what addTowerComponents writes onto a new tower, at tier 1 with its model', () => {
    const world = createWorld({ seed: 1 });
    const entity = world.create();
    addTowerComponents((def, data) => world.add(entity, def, data), { x: 2, y: 3 });
    expect(world.get(entity, Tower)).toMatchObject({ tier: 'basic', ...tierStats('basic') });
    expect(world.get(entity, Renderable)?.assetId).toBe(TOWER_TIERS.basic.assetId);
  });
});

describe('TOWER_TIERS', () => {
  it('builds towers from the basic row, so building and upgrading read one table', () => {
    expect(BUILDS.tower.basic).toBe(BASIC_TOWER);
    expect(BASIC_TOWER).toEqual({ assetId: 'tower.basic', range: TOWER_RANGE, cost: TOWER_COST });
  });

  it('chains each tier to the one it upgrades from, one level up, within its type', () => {
    for (const tier of Object.values(TOWER_TIERS)) {
      if (tier.from === null) {
        expect(TOWER_TYPES[tier.type].base).toBe(tier.id);
        expect(tier.level).toBe(1);
        continue;
      }
      expect(TOWER_TIERS[tier.from].type).toBe(tier.type);
      expect(TOWER_TIERS[tier.from].level + 1).toBe(tier.level);
    }
  });

  it('prices tier 2 at 60 behind the upgrade.tier2 unlock, with its own model', () => {
    expect(TOWER_TIERS['basic.2']).toMatchObject({ from: 'basic', cost: 60, assetId: 'tower.basic.2', requires: 'upgrade.tier2' });
    expect(TOWER_TIERS.basic.requires).toBeNull();
  });

  it('builds the acid tower as an alchemy tower behind tower.acid, its tier 2 at 60 behind upgrade.tier2 (#647)', () => {
    expect(TOWER_TYPES.acid).toEqual({ name: 'acid', towerClass: 'alchemy', base: 'acid', requires: 'tower.acid' });
    expect(TOWER_TYPES.basic.requires).toBeNull();
    expect(TOWER_TIERS.acid).toMatchObject({ level: 1, from: null, cost: TOWER_COST, assetId: 'tower.acid', requires: null });
    expect(TOWER_TIERS['acid.2']).toMatchObject({ level: 2, from: 'acid', cost: 60, assetId: 'tower.acid.2', requires: 'upgrade.tier2' });
  });
});

const UPGRADE_COST = TOWER_TIERS['basic.2'].cost;

/** A started game on the old U lane, with exactly `gold`, and its starting tower (landed and selectable). */
function newGame(gold: number = UPGRADE_COST): { world: World; tower: Entity } {
  const world = fieldWorld();
  setupGame(world);
  world.singleton(Build).gold = gold;
  const [row] = [...world.query(Starter)];
  if (row === undefined) throw new Error('no starting tower');
  return { world, tower: row[0] };
}

function upgrade(world: World, entity: Entity, to: TowerTierId = 'basic.2'): void {
  enqueueCommand(world, { type: 'upgradeTower', entity, to });
  step(world);
}

function upgradeEvents(world: World): GameEvent[] {
  return selectEvents(world).filter((event) => event.type === 'towerUpgraded');
}

describe('checkUpgrade', () => {
  it('lets a built tower with the gold and the unlock upgrade to the next tier', () => {
    const { world, tower } = newGame();
    expect(checkUpgrade(world, tower, 'basic.2')).toEqual({ ok: true });
  });

  it("refuses an entity that isn't a tower: a deposit, or one that doesn't exist", () => {
    const { world } = newGame();
    expect(checkUpgrade(world, startDeposit(world), 'basic.2')).toEqual({ ok: false, reason: 'notTower' });
    expect(checkUpgrade(world, 9999, 'basic.2')).toEqual({ ok: false, reason: 'notTower' });
  });

  it('refuses a tower that is pending or still landing, and allows it once landed', () => {
    const { world } = newGame(UPGRADE_COST + 100);
    const tile = field(5, 3);
    enqueueCommand(world, { type: 'placeTower', x: tile.x, y: tile.y });
    step(world);
    const [row] = [...world.query(Landing)];
    if (row === undefined) throw new Error('the tower was not placed');
    const placed = row[0];
    expect(checkUpgrade(world, placed, 'basic.2')).toEqual({ ok: false, reason: 'notBuilt' });
    stepN(world, 2);
    expect(world.get(placed, Landing)?.elapsedTicks).toBeGreaterThan(0);
    expect(checkUpgrade(world, placed, 'basic.2')).toEqual({ ok: false, reason: 'notBuilt' });
    stepN(world, TOWER_LANDING_TICKS);
    expect(world.has(placed, Landing)).toBe(false);
    expect(checkUpgrade(world, placed, 'basic.2')).toEqual({ ok: true });
  });

  it("refuses a tier that doesn't upgrade from the tower's tier: its own, or one it already has", () => {
    const { world, tower } = newGame(UPGRADE_COST * 3);
    expect(checkUpgrade(world, tower, 'basic')).toEqual({ ok: false, reason: 'notNext' });
    upgrade(world, tower);
    expect(checkUpgrade(world, tower, 'basic.2')).toEqual({ ok: false, reason: 'notNext' });
  });

  it("refuses a tier whose unlock isn't granted, before looking at the gold", () => {
    const { world, tower } = newGame(0);
    world.singleton(Unlocks).granted = [];
    expect(checkUpgrade(world, tower, 'basic.2')).toEqual({ ok: false, reason: 'locked' });
  });

  it('refuses when the gold is one short', () => {
    const { world, tower } = newGame(UPGRADE_COST - 1);
    expect(checkUpgrade(world, tower, 'basic.2')).toEqual({ ok: false, reason: 'gold' });
  });
});

describe('the upgradeTower command', () => {
  it("spends the gold and gives the tower tier 2's numbers and model, keeping its cooldown and its tags", () => {
    const { world, tower } = newGame(UPGRADE_COST + 7);
    const before = world.get(tower, Tower);
    if (before === undefined) throw new Error('no tower');
    before.nextFireTick = 1234;
    upgrade(world, tower);
    expect(world.singleton(Build).gold).toBe(7);
    expect(world.get(tower, Tower)).toMatchObject({ tier: 'basic.2', ...tierStats('basic.2'), nextFireTick: 1234 });
    expect(world.get(tower, Renderable)?.assetId).toBe('tower.basic.2');
    expect(world.has(tower, Starter)).toBe(true);
    expect(world.has(tower, Selectable)).toBe(true);
  });

  it('upgrades an acid tower to acid.2 with its numbers, model and target rule, and shows it as an acid tower (#647)', () => {
    const { world, tower } = newGame(TOWER_TIERS['acid.2'].cost);
    const data = world.get(tower, Tower);
    if (data === undefined) throw new Error('no tower');
    // Nothing builds an acid tower yet (#648), so the starter stands in for one.
    Object.assign(data, tierStats('acid'), { tier: 'acid' });
    expect(checkUpgrade(world, tower, 'basic.2')).toEqual({ ok: false, reason: 'notNext' });
    upgrade(world, tower, 'acid.2');
    expect(world.singleton(Build).gold).toBe(0);
    expect(world.get(tower, Tower)).toMatchObject({ tier: 'acid.2', ...tierStats('acid.2') });
    expect(world.get(tower, Renderable)?.assetId).toBe('tower.acid.2');
    enqueueCommand(world, { type: 'select', entity: tower });
    step(world);
    expect(selectSelection(world)?.stats).toMatchObject({ type: 'acid', targeting: 'uncorrodedArmourFirst', tier: 'acid.2', level: 2, armourDamage: 3 });
  });

  it("emits towerUpgraded at the tower's tile centre, with the tier, its level and its model, on the tick it applied", () => {
    const { world, tower } = newGame();
    stepN(world, 10);
    const tick = world.singleton(Time).tick;
    upgrade(world, tower);
    expect(upgradeEvents(world)).toEqual([
      {
        type: 'towerUpgraded',
        entity: tower,
        tier: 'basic.2',
        level: 2,
        assetId: 'tower.basic.2',
        x: START_TOWER_TILE.x + 0.5,
        y: START_TOWER_TILE.y + 0.5,
        tick,
      },
    ]);
  });

  it('applies at once while paused', () => {
    const { world, tower } = newGame();
    enqueueCommand(world, { type: 'togglePause' });
    step(world);
    upgrade(world, tower);
    expect(world.singleton(Time).paused).toBe(true);
    expect(world.get(tower, Tower)?.tier).toBe('basic.2');
    expect(upgradeEvents(world)).toHaveLength(1);
  });

  it('spends once when the same upgrade is sent twice in one step: the second sees tier 2 and fails', () => {
    const { world, tower } = newGame(UPGRADE_COST * 2);
    enqueueCommand(world, { type: 'upgradeTower', entity: tower, to: 'basic.2' });
    upgrade(world, tower);
    expect(world.singleton(Build).gold).toBe(UPGRADE_COST);
    expect(upgradeEvents(world)).toHaveLength(1);
  });

  it('drops a refused upgrade silently: no gold spent, no change, no event', () => {
    const { world, tower } = newGame(UPGRADE_COST - 1);
    const before = structuredClone(world.get(tower, Tower));
    upgrade(world, tower);
    expect(world.singleton(Build).gold).toBe(UPGRADE_COST - 1);
    expect(world.get(tower, Tower)).toEqual(before);
    expect(world.get(tower, Renderable)?.assetId).toBe('tower.basic');
    expect(upgradeEvents(world)).toEqual([]);
  });

  it("drops a replayed command naming a tier that doesn't exist", () => {
    const { world, tower } = newGame();
    const replayed: Command = JSON.parse(JSON.stringify({ type: 'upgradeTower', entity: tower, to: 'basic.9' }));
    enqueueCommand(world, replayed);
    step(world);
    expect(world.get(tower, Tower)?.tier).toBe('basic');
    expect(world.singleton(Build).gold).toBe(UPGRADE_COST);
  });
});

describe("the selected tower's upgrades", () => {
  function selectedUpgrades(world: World, tower: Entity): readonly UpgradeView[] | undefined {
    enqueueCommand(world, { type: 'select', entity: tower });
    step(world);
    return selectSelection(world)?.stats?.upgrades;
  }

  it("offers tier 2 with tierStats' numbers and the check the command would get, and nothing once bought", () => {
    const { world, tower } = newGame();
    const stats = tierStats('basic.2');
    expect(selectedUpgrades(world, tower)).toEqual([
      {
        to: 'basic.2',
        level: 2,
        cost: UPGRADE_COST,
        damage: stats.damage,
        armourDamage: 5,
        onHit: null,
        shotsPerSecond: TICK_RATE / stats.fireIntervalTicks,
        range: stats.range,
        check: { ok: true },
      },
    ]);
    upgrade(world, tower);
    expect(selectedUpgrades(world, tower)).toEqual([]);
  });

  it('carries the refusal when the tier is locked', () => {
    const { world, tower } = newGame();
    world.singleton(Unlocks).granted = [];
    expect(selectedUpgrades(world, tower)).toMatchObject([{ to: 'basic.2', check: { ok: false, reason: 'locked' } }]);
  });
});

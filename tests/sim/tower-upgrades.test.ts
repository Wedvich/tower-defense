import { describe, expect, it } from 'vitest';
import { Landing, Starter } from '../../src/sim/components.ts';
import { Build, Unlocks } from '../../src/sim/singletons.ts';
import { startDeposit } from '../../src/sim/systems/testing.ts';
import { createGameSession } from '../../src/session.ts';
import {
  createWorld,
  enqueueCommand,
  Renderable,
  selectEvents,
  selectHud,
  selectSelection,
  serialize,
  setupGame,
  step,
  Tower,
  type Entity,
  type GameEvent,
  type TowerStatsView,
  type TowerTierId,
  type UpgradeRefusal,
  type World,
} from '../../src/sim/index.ts';
import { field } from './startMap.ts';

// Tower upgrades (#615, design #607 as revised and decided on 2026-12-06), seed 1. Tier 2's numbers are written out
// here rather than read from `TOWER_TIERS`, so a later rebalance shows up as a change to this file.
const SEED = 1;
/** What the tower panel shows of each tier. */
const TIER_1 = { tier: 'basic', level: 1, damage: 5, range: 4.5 } as const;
const TIER_2 = { tier: 'basic.2', level: 2, damage: 10, range: 5.5 } as const;
const TIER_1_MODEL = 'tower.basic';
const TIER_2_MODEL = 'tower.basic.2';
const TIER_2_COST = 60;
/** Both tiers fire every 51 ticks: tier 2 doesn't change the fire rate. */
const FIRE_INTERVAL_TICKS = 51;
/** Beside the west lane's kink, west of the starting tower (start-region tiles). */
const BUILD_SITE = { x: 1, y: 12 };

function newGame(): World {
  const world = createWorld({ seed: SEED });
  setupGame(world);
  return world;
}

function setGold(world: World, gold: number): void {
  world.singleton(Build).gold = gold;
}

function starter(world: World): Entity {
  const [first, ...rest] = [...world.query(Starter)].map(([entity]) => entity);
  if (first === undefined || rest.length > 0) throw new Error('expected one starter tower');
  return first;
}

/** Places a tower on `BUILD_SITE` and steps until it has landed. */
function builtTower(world: World): Entity {
  enqueueCommand(world, { type: 'placeTower', ...field(world, BUILD_SITE) });
  for (let i = 0; i < 600; i++) {
    step(world);
    const landed = selectEvents(world).find((event) => event.type === 'towerLanded');
    if (landed !== undefined) return landed.entity;
  }
  throw new Error('the placed tower never landed');
}

/** The tower panel's numbers for `entity`, through the selection, as the UI reads them. */
function panel(world: World, entity: Entity): TowerStatsView {
  enqueueCommand(world, { type: 'select', entity });
  step(world);
  const stats = selectSelection(world)?.stats;
  if (stats === undefined || stats === null) throw new Error(`entity ${entity} shows no tower stats`);
  return stats;
}

/** Queues `upgradeTower` and runs the step that applies it; returns that step's `towerUpgraded` events. */
function upgrade(world: World, entity: Entity, to: TowerTierId = TIER_2.tier): Extract<GameEvent, { type: 'towerUpgraded' }>[] {
  enqueueCommand(world, { type: 'upgradeTower', entity, to });
  step(world);
  return selectEvents(world).filter((event) => event.type === 'towerUpgraded');
}

/** What an upgrade may change; a refused one changes none of it. */
function towerState(world: World, entity: Entity): unknown {
  return { gold: selectHud(world).gold, tower: world.get(entity, Tower), assetId: world.get(entity, Renderable)?.assetId };
}

/** Steps until `entity` has fired `shots` times, and returns the tick of each shot. */
function shotsOf(world: World, entity: Entity, shots: number): number[] {
  const ticks: number[] = [];
  for (let i = 0; i < 36_000 && ticks.length < shots; i++) {
    step(world);
    for (const event of selectEvents(world)) if (event.type === 'towerFired' && event.entity === entity) ticks.push(event.tick);
  }
  if (ticks.length < shots) throw new Error(`only ${ticks.length} shots`);
  return ticks;
}

/** Steps until a bolt hits an enemy, and returns its damage. With one tower on the map, every hit is that tower's. */
function firstHitDamage(world: World): number {
  for (let i = 0; i < 36_000; i++) {
    step(world);
    const hit = selectEvents(world).find((event) => event.type === 'enemyHit');
    if (hit !== undefined) return hit.damage;
  }
  throw new Error('no hit');
}

describe('tower upgrades (#615)', () => {
  it('upgrades a built tower to tier 2 for 60 gold: damage 10, range 5.5, the same fire interval, model tower.basic.2', () => {
    const world = newGame();
    const tower = builtTower(world);
    setGold(world, 100);
    const before = panel(world, tower);
    expect(before).toMatchObject({ ...TIER_1, starter: false, shotsPerSecond: 60 / FIRE_INTERVAL_TICKS });
    // The offer the panel shows is what the tower gets.
    expect(before.upgrades).toEqual([
      { to: TIER_2.tier, level: 2, cost: TIER_2_COST, damage: 10, armourDamage: 5, onHit: null, range: 5.5, shotsPerSecond: 60 / FIRE_INTERVAL_TICKS, check: { ok: true } },
    ]);
    const { nextFireTick } = world.get(tower, Tower) ?? { nextFireTick: -1 };

    // Commands apply at the start of a step, so the event carries the tick before it.
    const { tick } = selectHud(world);
    const site = field(world, BUILD_SITE);
    expect(upgrade(world, tower)).toEqual([
      { type: 'towerUpgraded', entity: tower, tier: TIER_2.tier, level: 2, assetId: TIER_2_MODEL, x: site.x + 0.5, y: site.y + 0.5, tick },
    ]);
    expect(selectHud(world).gold).toBe(40);
    expect(world.get(tower, Tower)).toMatchObject({ tier: TIER_2.tier, damage: 10, range: 5.5, fireIntervalTicks: FIRE_INTERVAL_TICKS, nextFireTick });
    expect(world.get(tower, Renderable)).toEqual({ assetId: TIER_2_MODEL });
    const after = selectSelection(world);
    expect(after?.range).toBe(5.5);
    // Tier 2 is the top tier: nothing more to offer.
    expect(after?.stats).toMatchObject({ ...TIER_2, starter: false, shotsPerSecond: 60 / FIRE_INTERVAL_TICKS, upgrades: [] });
  });

  it('upgrades the starting tower like a built one and keeps its Starter tag; its bolts then hit for 10, at most every 51 ticks', () => {
    const world = newGame();
    const tower = starter(world);
    setGold(world, TIER_2_COST);
    expect(upgrade(world, tower)).toHaveLength(1);
    expect(selectHud(world).gold).toBe(0);
    expect(world.has(tower, Starter)).toBe(true);
    expect(panel(world, tower)).toMatchObject({ ...TIER_2, starter: true, upgrades: [] });

    // A shot waits for the aim, so some gaps run longer; the shortest is the fire interval.
    const shots = shotsOf(world, tower, 8);
    expect(Math.min(...shots.slice(1).map((shot, i) => shot - (shots[i] ?? 0)))).toBe(FIRE_INTERVAL_TICKS);
    expect(firstHitDamage(world)).toBe(10);
  });

  describe('refuses an upgrade, spending nothing and changing nothing', () => {
    type Case = { readonly name: string; readonly reason: UpgradeRefusal; readonly arrange: (world: World) => { entity: Entity; to?: TowerTierId } };
    const cases: readonly Case[] = [
      { name: 'for something that isn’t a tower (a deposit)', reason: 'notTower', arrange: (world) => ({ entity: startDeposit(world) }) },
      {
        name: 'for a tower still landing',
        reason: 'notBuilt',
        arrange: (world) => {
          enqueueCommand(world, { type: 'placeTower', ...field(world, BUILD_SITE) });
          step(world);
          const [[entity] = []] = [...world.query(Landing)];
          if (entity === undefined) throw new Error('no landing tower');
          return { entity };
        },
      },
      { name: 'to the tier it already has', reason: 'notNext', arrange: (world) => ({ entity: starter(world), to: TIER_1.tier }) },
      {
        name: 'past the top tier',
        reason: 'notNext',
        arrange: (world) => {
          const entity = starter(world);
          setGold(world, TIER_2_COST);
          expect(upgrade(world, entity)).toHaveLength(1);
          return { entity };
        },
      },
      {
        name: 'to a tier not unlocked',
        reason: 'locked',
        arrange: (world) => {
          world.singleton(Unlocks).granted = [];
          return { entity: starter(world) };
        },
      },
      {
        name: 'with 59 gold, one short',
        reason: 'gold',
        arrange: (world) => {
          setGold(world, TIER_2_COST - 1);
          return { entity: starter(world) };
        },
      },
    ];

    it.each(cases)('$reason: $name', ({ reason, arrange }) => {
      const world = newGame();
      const { entity, to = TIER_2.tier } = arrange(world);
      // Enough gold for any other refusal, so only the reason under test applies.
      if (reason !== 'gold') setGold(world, 1_000);
      const before = towerState(world, entity);
      expect(upgrade(world, entity, to)).toEqual([]);
      expect(towerState(world, entity)).toEqual(before);
    });

    it.each(['locked', 'gold'] as const)('shows the panel’s tier-2 offer as refused for %s', (reason) => {
      const world = newGame();
      if (reason === 'locked') world.singleton(Unlocks).granted = [];
      setGold(world, reason === 'gold' ? TIER_2_COST - 1 : TIER_2_COST);
      expect(panel(world, starter(world)).upgrades.map(({ to, check }) => ({ to, check }))).toEqual([
        { to: TIER_2.tier, check: { ok: false, reason } },
      ]);
    });

    it('spends once for two upgrades of one tower in one step: the second is notNext', () => {
      const world = newGame();
      const tower = starter(world);
      setGold(world, 2 * TIER_2_COST);
      enqueueCommand(world, { type: 'upgradeTower', entity: tower, to: TIER_2.tier });
      expect(upgrade(world, tower)).toHaveLength(1);
      expect(selectHud(world).gold).toBe(TIER_2_COST);
    });
  });

  it('upgrades at once while paused, with the clock stopped, and the tower fires at tier 2 after resuming', () => {
    const world = newGame();
    const tower = starter(world);
    setGold(world, TIER_2_COST);
    enqueueCommand(world, { type: 'togglePause' });
    step(world);
    const { tick, paused } = selectHud(world);
    expect(paused).toBe(true);

    expect(upgrade(world, tower)).toEqual([expect.objectContaining({ entity: tower, tier: TIER_2.tier, tick })]);
    expect(selectHud(world)).toMatchObject({ tick, paused: true, gold: 0 });
    expect(world.get(tower, Tower)).toMatchObject({ tier: TIER_2.tier, damage: 10, range: 5.5 });

    enqueueCommand(world, { type: 'togglePause' });
    expect(firstHitDamage(world)).toBe(10);
  });

  it('resets upgrades on Restart: the new game’s tower is tier 1 and the world is a fresh one', () => {
    const session = createGameSession({ chooseSeed: () => SEED });
    const tower = starter(session.world);
    setGold(session.world, TIER_2_COST);
    enqueueCommand(session.world, { type: 'upgradeTower', entity: tower, to: TIER_2.tier });
    session.step();
    expect(session.world.get(tower, Tower)?.tier).toBe(TIER_2.tier);

    session.restart();
    const towers = [...session.world.query(Tower, Renderable)].map(([, { tier, damage, range }, { assetId }]) => ({ tier, damage, range, assetId }));
    expect(towers).toEqual([{ tier: TIER_1.tier, damage: TIER_1.damage, range: TIER_1.range, assetId: TIER_1_MODEL }]);
    expect(serialize(session.world)).toBe(serialize(newGame()));
  });
});

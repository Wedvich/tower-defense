import { describe, expect, it } from 'vitest';
import { TowerStats } from '../../src/sim/components.ts';
import { ARMOUR_BLOCK, ENEMY_TYPES, STARTING_GOLD, TICK_RATE, TOWER_TIERS } from '../../src/sim/config.ts';
import { Build, Unlocks } from '../../src/sim/singletons.ts';
import { addEnemy, addTower, field as fieldTile, fieldWorld } from '../../src/sim/systems/testing.ts';
import { addEnemyComponents } from '../../src/sim/utils/enemy.ts';
import {
  Armour,
  createWorld,
  enqueueCommand,
  Health,
  isActive,
  Landing,
  Renderable,
  selectBuild,
  selectEvents,
  selectHud,
  selectPlacement,
  selectSelection,
  setupGame,
  StatusEffects,
  step,
  Tower,
  type Entity,
  type GameEvent,
  type Point,
  type TowerTypeName,
  type World,
} from '../../src/sim/index.ts';
import { field } from './startMap.ts';
import { rampedHealth } from './waveSchedule.ts';

// Armour, corrosion and the acid tower seen from a game (#655, design #640 Revision 3 as Martin decided it), seed 1.
// Building runs in a new game. The fights run on a quiet field: `FIELD_MAP`'s one lane with no spawner, so the only
// enemies are the ones a test stands on the lane, and every tower is bought by command and fires real projectiles.
// Enemies stand still (0 tiles a second), so which hit lands when depends on the towers alone.
const SEED = 1;
const ACID = TOWER_TIERS.acid;
const ACID_2 = TOWER_TIERS['acid.2'];
const BASIC = TOWER_TIERS.basic;
/** Armour a corroded enemy loses a tick to wear. */
const WEAR_PER_TICK = 16 / TICK_RATE;
/** The quiet field's tower tile: 2 tiles south of the lane, which runs east along row 2.5 from its column 0. */
const TOWER_TILE = fieldTile(6, 4);
/** Along the lane: right beside the tower, and a tile further on. */
const BESIDE = 6.5;
const FURTHER = 7.5;

type Hit = Extract<GameEvent, { type: 'enemyHit' }>;

/** A world with the quiet field's map and no spawner, holding `gold`. */
function quietField(gold: number): World {
  const world = fieldWorld(SEED);
  world.singleton(Build).gold = gold;
  return world;
}

/** A brute of wave `wave` standing `distance` tiles along the lane, with its wave's armour and health. */
function addBrute(world: World, distance: number, wave = 1): Entity {
  const entity = world.create();
  const { brute } = ENEMY_TYPES;
  const type = { ...brute, tilesPerSecond: 0, armour: rampedHealth(brute.armour, wave), health: rampedHealth(brute.health, wave) };
  addEnemyComponents((def, data) => world.add(entity, def, data), world, 0, type, distance);
  return entity;
}

/** Builds a `tower` on `tile` by command and steps until it has landed; returns it. */
function build(world: World, tower: TowerTypeName, tile: Point = TOWER_TILE): Entity {
  enqueueCommand(world, { type: 'placeTower', ...tile, tower });
  for (let i = 0; i < 600; i++) {
    step(world);
    const landed = selectEvents(world).find((event) => event.type === 'towerLanded');
    if (landed !== undefined) return landed.entity;
  }
  throw new Error(`the ${tower} tower never landed`);
}

/** What one step did to `enemy`: its hits, whether its armour broke, and its numbers after the step. */
interface Tick {
  readonly tick: number;
  readonly hits: readonly Hit[];
  readonly broke: boolean;
  readonly armour: number;
  readonly health: number;
  readonly untilTick: number;
  readonly strength: number;
}

function stepOnce(world: World, enemy: Entity): Tick {
  step(world);
  const events = selectEvents(world);
  const slot = world.get(enemy, StatusEffects)?.corroded;
  return {
    tick: selectHud(world).tick,
    hits: events.filter((event): event is Hit => event.type === 'enemyHit' && event.entity === enemy),
    broke: events.some((event) => event.type === 'armourBroken' && event.entity === enemy),
    armour: world.get(enemy, Armour)?.current ?? 0,
    health: world.get(enemy, Health)?.current ?? 0,
    untilTick: slot?.untilTick ?? -1,
    strength: slot?.strength ?? -1,
  };
}

/** Steps until `enemy` has taken `count` hits, or is gone; every step on the way. */
function stepUntilHits(world: World, enemy: Entity, count: number): Tick[] {
  const ticks: Tick[] = [];
  let hits = 0;
  for (let i = 0; i < 60 * TICK_RATE && hits < count && world.has(enemy, Health); i++) {
    const tick = stepOnce(world, enemy);
    ticks.push(tick);
    hits += tick.hits.length;
  }
  if (hits < count) throw new Error(`only ${hits} of ${count} hits`);
  return ticks;
}

/** Each hit's armour and health damage, in order. */
function splits(ticks: readonly Tick[]): [number, number][] {
  return ticks.flatMap(({ hits }) => hits.map(({ armourDamage, damage }): [number, number] => [armourDamage, damage]));
}

function hitTicks(ticks: readonly Tick[]): Tick[] {
  return ticks.filter(({ hits }) => hits.length > 0);
}

/** Selects `enemy` from the next step on, so the panel's view of it can be read after any step. */
function select(world: World, enemy: Entity): void {
  enqueueCommand(world, { type: 'select', entity: enemy });
}

function corrodedSeconds(world: World): number | null | undefined {
  return selectSelection(world)?.enemy?.corrodedSeconds;
}

describe('building an acid tower (#648)', () => {
  it('builds one for exactly its 50 gold, and cancelling it before it lands refunds the same 50', () => {
    const world = createWorld({ seed: SEED });
    setupGame(world);
    expect(STARTING_GOLD).toBe(ACID.cost);
    expect(selectBuild(world, 'tower', 'acid')).toMatchObject({ assetId: 'tower.acid', cost: ACID.cost, range: ACID.range, unlocked: true });
    enqueueCommand(world, { type: 'togglePause' });
    step(world);

    enqueueCommand(world, { type: 'placeTower', ...field(world, { x: 1, y: 12 }), tower: 'acid' });
    step(world);
    const pending = selectBuild(world, 'tower', 'acid').pending;
    if (pending === null) throw new Error('no pending acid tower');
    expect(selectHud(world).gold).toBe(STARTING_GOLD - ACID.cost);
    expect(world.get(pending.entity, Tower)?.tier).toBe('acid');
    expect(world.get(pending.entity, Renderable)?.assetId).toBe('tower.acid');
    expect(world.get(pending.entity, Landing)?.elapsedTicks).toBe(0);
    expect(selectPlacement(world, field(world, { x: 5, y: 12 }), 'tower', 'acid')).toEqual({ ok: false, reason: 'gold' });

    enqueueCommand(world, { type: 'cancelTower', entity: pending.entity });
    step(world);
    expect(selectHud(world).gold).toBe(STARTING_GOLD);
    expect(world.has(pending.entity, Tower)).toBe(false);
    expect(selectBuild(world, 'tower', 'acid').pending).toBeNull();
  });

  it('refuses an acid tower with notUnlocked while tower.acid is not granted, gold or not, and spends nothing', () => {
    const world = createWorld({ seed: SEED });
    setupGame(world);
    const unlocks = world.singleton(Unlocks);
    unlocks.granted = unlocks.granted.filter((id) => id !== 'tower.acid');
    const tile = field(world, { x: 1, y: 12 });
    expect(selectBuild(world, 'tower', 'acid').unlocked).toBe(false);
    expect(selectPlacement(world, tile, 'tower', 'acid')).toEqual({ ok: false, reason: 'notUnlocked' });
    world.singleton(Build).gold = 0;
    // Checked before gold: the player is told what's missing first.
    expect(selectPlacement(world, tile, 'tower', 'acid')).toEqual({ ok: false, reason: 'notUnlocked' });
    world.singleton(Build).gold = STARTING_GOLD;

    enqueueCommand(world, { type: 'placeTower', ...tile, tower: 'acid' });
    step(world);
    expect(selectHud(world).gold).toBe(STARTING_GOLD);
    expect([...world.query(Tower)]).toHaveLength(1);

    // The basic tower needs no unlock.
    enqueueCommand(world, { type: 'placeTower', ...tile });
    step(world);
    expect(selectHud(world).gold).toBe(STARTING_GOLD - BASIC.cost);
    expect([...world.query(Tower)].map(([, { tier }]) => tier).sort()).toEqual(['basic', 'basic']);
  });
});

describe('armour (#645)', () => {
  it('blocks half of each basic bolt while armour is left: a wave-1 brute’s 10 armour takes 4 bolts of 2.5, then health takes 5 each', () => {
    const world = quietField(BASIC.cost);
    const brute = addBrute(world, BESIDE);
    build(world, 'basic');
    const ticks = stepUntilHits(world, brute, 8);

    expect(splits(ticks)).toEqual([...Array.from({ length: 4 }, () => [2.5, 0]), ...Array.from({ length: 4 }, () => [0, 5])]);
    // Broken once, by the 4th bolt.
    expect(ticks.filter(({ broke }) => broke)).toEqual([hitTicks(ticks)[3]]);
    expect(world.has(brute, Health)).toBe(false);
  });

  it('carries a bolt that empties the armour into health in proportion: a wave-2 brute’s 11 armour leaves 1 for the 5th bolt, which does 3 to health', () => {
    const world = quietField(BASIC.cost);
    const brute = addBrute(world, BESIDE, 2);
    expect([world.get(brute, Armour)?.current, world.get(brute, Health)?.current]).toEqual([11, 22]);
    build(world, 'basic');
    const ticks = stepUntilHits(world, brute, 9);

    // 1 armour is 2/5 of the 2.5 the bolt would take, so health gets the other 3/5 of its 5.
    expect(splits(ticks)).toEqual([...Array.from({ length: 4 }, () => [2.5, 0]), [1, 3], ...Array.from({ length: 4 }, () => [0, 5])]);
    expect(ticks.filter(({ broke }) => broke)).toEqual([hitTicks(ticks)[4]]);
  });

  it('blocks at most ARMOUR_BLOCK of a heavy hit: a 14 hit takes 9 off the armour, not 7', () => {
    // No tower hits harder than 10 today, where half the hit and ARMOUR_BLOCK are both 5, so a test tower deals 14.
    const world = quietField(0);
    const brute = addBrute(world, BESIDE);
    addTower(world, TOWER_TILE.x + 0.5, TOWER_TILE.y + 0.5, { damage: 14, range: 4.5 });
    const ticks = stepUntilHits(world, brute, 2);

    const [first, second] = splits(ticks);
    expect(first).toEqual([14 - ARMOUR_BLOCK, 0]);
    // The 1 armour left carries the rest: 14 × (1 − 1/9).
    expect(second?.[0]).toBe(1);
    expect(second?.[1]).toBeCloseTo(14 * (1 - 1 / 9), 10);
  });
});

describe('corrosion (#647)', () => {
  it('starts with the acid tower’s first hit on a brute: unblocked, enemyHit says corroded, and the brute is corroded for 4 s at 16 a second', () => {
    const world = quietField(ACID.cost);
    const brute = addBrute(world, BESIDE, 40);
    select(world, brute);
    build(world, 'acid');
    const [hit] = hitTicks(stepUntilHits(world, brute, 1));
    if (hit === undefined) throw new Error('no hit');

    expect(hit.hits.map(({ armourDamage, damage, corroded }) => ({ armourDamage, damage, corroded }))).toEqual([
      { armourDamage: ACID.damage, damage: 0, corroded: true },
    ]);
    expect({ untilTick: hit.untilTick, strength: hit.strength }).toEqual({ untilTick: hit.tick + 4 * TICK_RATE, strength: 16 });
    expect(corrodedSeconds(world)).toBe(4);
  });

  it('wears 16 armour a second off a corroded brute between hits, and never its health', () => {
    const world = quietField(ACID.cost);
    const brute = addBrute(world, BESIDE, 40);
    build(world, 'acid');
    const ticks = stepUntilHits(world, brute, 2);
    const first = ticks.findIndex(({ hits }) => hits.length > 0);
    const between = ticks.slice(first, -1);
    expect(between.length).toBe(ACID.fireIntervalTicks);

    for (const [before, after] of between.slice(0, -1).map((tick, i) => [tick, between[i + 1]] as const)) {
      expect(after?.hits).toEqual([]);
      expect(before.armour - (after?.armour ?? 0)).toBeCloseTo(WEAR_PER_TICK, 10);
      expect(after?.health).toBe(rampedHealth(ENEMY_TYPES.brute.health, 40));
    }
  });

  it('refreshes on a re-hit, never stacks: the time runs from the new hit, and the wear stays 16 a second', () => {
    const world = quietField(ACID.cost);
    const brute = addBrute(world, BESIDE, 40);
    build(world, 'acid');
    const ticks = stepUntilHits(world, brute, 2);
    const [first, second] = hitTicks(ticks);
    if (first === undefined || second === undefined) throw new Error('fewer than 2 hits');
    expect(second.tick).toBeLessThan(first.untilTick);
    expect(second.hits[0]?.corroded).toBe(true);
    expect({ untilTick: second.untilTick, strength: second.strength }).toEqual({ untilTick: second.tick + 4 * TICK_RATE, strength: 16 });

    const next = stepOnce(world, brute);
    expect(next.hits).toEqual([]);
    expect(second.armour - next.armour).toBeCloseTo(WEAR_PER_TICK, 10);
  });

  it('lifts the block: a basic bolt takes 2.5 off a brute’s armour, and all 5 once an acid tower has corroded it', () => {
    // A wave-100 brute: its 109 armour lasts the watch under wear and both towers' hits, so no bolt carries.
    const world = quietField(BASIC.cost + ACID.cost);
    const brute = addBrute(world, BESIDE, 100);
    const basic = build(world, 'basic', fieldTile(6, 1));
    const dealt = (): number => world.get(basic, TowerStats)?.damageDealt ?? 0;
    // The basic tower's armour damage on each step it hits: what it is credited, as the brute keeps its health throughout.
    const basicHits: { readonly corroded: boolean; readonly armour: number }[] = [];
    const watch = (steps: number): void => {
      for (let i = 0; i < steps; i++) {
        const before = dealt();
        const tick = stepOnce(world, brute);
        if (dealt() > before) basicHits.push({ corroded: isActive({ untilTick: tick.untilTick, strength: tick.strength }, tick.tick), armour: dealt() - before });
        expect(tick.health).toBe(rampedHealth(ENEMY_TYPES.brute.health, 100));
      }
    };
    watch(2 * BASIC.fireIntervalTicks);
    build(world, 'acid');
    watch(3 * TICK_RATE);

    expect(basicHits.filter(({ corroded }) => !corroded).length).toBeGreaterThanOrEqual(2);
    expect(basicHits.filter(({ corroded }) => corroded).length).toBeGreaterThanOrEqual(2);
    for (const { corroded, armour } of basicHits) expect(armour).toBe(corroded ? BASIC.damage : BASIC.damage / 2);
  });

  it('ends at zero armour: the wear empties a wave-1 brute’s between shots, with one armourBroken on a step with no hit, and no health lost', () => {
    const world = quietField(ACID.cost);
    const brute = addBrute(world, BESIDE);
    select(world, brute);
    build(world, 'acid');
    const ticks = stepUntilHits(world, brute, 2);
    const [first, second] = hitTicks(ticks);
    const broken = ticks.filter(({ broke }) => broke);
    if (first === undefined || second === undefined || broken[0] === undefined) throw new Error('missing a hit or the break');

    expect(broken).toHaveLength(1);
    const [brokeAt] = broken;
    // 10 − 2 = 8 left after the first hit, gone in 30 ticks of wear: before the second shot, 60 ticks on.
    expect(brokeAt.tick).toBeGreaterThan(first.tick);
    expect(brokeAt.tick).toBeLessThan(second.tick);
    expect(brokeAt.hits).toEqual([]);
    expect(brokeAt.armour).toBe(0);
    expect(brokeAt.health).toBe(ENEMY_TYPES.brute.health);
    expect(brokeAt.untilTick).toBe(brokeAt.tick);

    // Unarmoured now: the next acid hit is just its 2 damage, and starts nothing.
    expect(second.hits.map(({ armourDamage, damage, corroded }) => ({ armourDamage, damage, corroded }))).toEqual([
      { armourDamage: 0, damage: ACID.damage, corroded: false },
    ]);
    expect(second.untilTick).toBe(brokeAt.tick);
    expect(second.broke).toBe(false);
    expect(corrodedSeconds(world)).toBeNull();
  });

  it('never corrodes a grunt: an acid hit on one is just its 2 damage', () => {
    const world = quietField(ACID.cost);
    const grunt = addEnemy(world, BESIDE, 0);
    build(world, 'acid');
    const ticks = stepUntilHits(world, grunt, 5);

    expect(ticks.flatMap(({ hits }) => hits.map(({ armourDamage, damage, corroded }) => ({ armourDamage, damage, corroded })))).toEqual(
      Array.from({ length: 5 }, () => ({ armourDamage: 0, damage: ACID.damage, corroded: false })),
    );
    for (const tick of ticks) expect(isActive({ untilTick: tick.untilTick, strength: tick.strength }, tick.tick)).toBe(false);
    expect(world.has(grunt, Health)).toBe(false);
  });
});

describe('the acid tower’s upgrade (#648)', () => {
  it('upgrades to acid.2 for 60 gold: 3 damage, range 5.5 and the same corrosion, with nothing above it', () => {
    const world = quietField(ACID.cost + ACID_2.cost);
    const tower = build(world, 'acid');
    enqueueCommand(world, { type: 'select', entity: tower });
    step(world);
    const corrosion = { status: 'corroded', ticks: 4 * TICK_RATE, strength: 16 };
    expect(selectSelection(world)?.stats).toMatchObject({
      type: 'acid',
      tier: 'acid',
      level: 1,
      damage: 2,
      armourDamage: 2,
      onHit: corrosion,
      shotsPerSecond: 1,
      range: 4.5,
      targeting: 'uncorrodedArmourFirst',
      upgrades: [{ to: 'acid.2', level: 2, cost: 60, damage: 3, armourDamage: 3, onHit: corrosion, shotsPerSecond: 1, range: 5.5, check: { ok: true } }],
    });

    enqueueCommand(world, { type: 'upgradeTower', entity: tower, to: 'acid.2' });
    step(world);
    expect(selectEvents(world).filter((event) => event.type === 'towerUpgraded')).toMatchObject([
      { entity: tower, tier: 'acid.2', level: 2, assetId: 'tower.acid.2' },
    ]);
    expect(selectHud(world).gold).toBe(0);
    expect(selectSelection(world)?.stats).toMatchObject({
      type: 'acid',
      tier: 'acid.2',
      level: 2,
      damage: 3,
      armourDamage: 3,
      onHit: corrosion,
      shotsPerSecond: 1,
      range: 5.5,
      targeting: 'uncorrodedArmourFirst',
      upgrades: [],
    });

    const brute = addBrute(world, BESIDE, 40);
    const [hit] = hitTicks(stepUntilHits(world, brute, 1));
    expect(hit?.hits.map(({ armourDamage, damage, corroded }) => ({ armourDamage, damage, corroded }))).toEqual([
      { armourDamage: 3, damage: 0, corroded: true },
    ]);
  });
});

describe('the acid tower’s targeting (#648)', () => {
  /** Two wave-40 brutes in range, `ahead` a tile further along than `behind`; whom `tower`'s first 3 hits land on. */
  function firstThreeTargets(tower: TowerTypeName): { ahead: Entity; behind: Entity; targets: Entity[]; aheadCorroded: boolean } {
    const world = quietField(TOWER_TIERS[tower].cost);
    const ahead = addBrute(world, FURTHER, 40);
    const behind = addBrute(world, BESIDE, 40);
    build(world, tower);
    const targets: Entity[] = [];
    let aheadCorroded = true;
    for (let i = 0; i < 10 * TICK_RATE && targets.length < 3; i++) {
      step(world);
      const { tick } = selectHud(world);
      for (const event of selectEvents(world)) if (event.type === 'enemyHit') targets.push(event.entity);
      const slot = world.get(ahead, StatusEffects)?.corroded;
      // Ahead stays corroded and armoured from the first hit on: its 49 armour outlasts 3 s of wear.
      if (targets.length > 0 && tower === 'acid') aheadCorroded &&= slot !== undefined && isActive(slot, tick) && (world.get(ahead, Armour)?.current ?? 0) > 0;
    }
    return { ahead, behind, targets, aheadCorroded };
  }

  it('skips a corroded brute for an uncorroded one behind it, then keeps that one once both are corroded', () => {
    const { ahead, behind, targets, aheadCorroded } = firstThreeTargets('acid');
    expect(targets).toEqual([ahead, behind, behind]);
    expect(aheadCorroded).toBe(true);
  });

  it('where a basic tower keeps hitting the brute furthest along', () => {
    const { ahead, targets } = firstThreeTargets('basic');
    expect(targets).toEqual([ahead, ahead, ahead]);
  });
});

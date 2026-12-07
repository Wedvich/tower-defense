import { describe, expect, it } from 'vitest';
import { Armour, Enemy, Health, LeakCost } from '../../src/sim/components.ts';
import {
  BRUTE_BAG_SIZE,
  ARMOUR_BLOCK,
  ARMOUR_BLOCK_MAX_SHARE,
  BRUTES_PER_BAG,
  ENEMY_TYPES,
  TOWER_DAMAGE,
  type EnemyType,
} from '../../src/sim/config.ts';
import {
  createWorld,
  enqueueCommand,
  Renderable,
  selectEvents,
  selectHud,
  selectVolcano,
  setupGame,
  Speed,
  step,
  type Entity,
  type GameEvent,
  type World,
} from '../../src/sim/index.ts';
import { field } from './startMap.ts';
import { clearAfter, firstSpawns, rampedHealth } from './waveSchedule.ts';

// Brute scenarios from #183 (epic #180), seed 1. Every number comes from the enemy-type table and config, so tuning
// the brute keeps these passing; what they pin down is how the sim uses the table.
const SEED = 1;
const GRUNT = ENEMY_TYPES.grunt;
const BRUTE = ENEMY_TYPES.brute;
/**
 * South of the west lane's straight approach (start-region tiles), where a second tower keeps the first brute in range
 * until it dies.
 */
const SECOND_TOWER = { x: 1, y: 17 };

/**
 * `BRUTE_BAG_SIZE`, checked to hold a real mix: some brutes and some grunts in every bag, not all of one (which would
 * make the checks below vacuous or hang their loops).
 */
function bagSize(): number {
  if (!Number.isInteger(BRUTE_BAG_SIZE) || BRUTE_BAG_SIZE < 2) throw new Error(`BRUTE_BAG_SIZE is ${BRUTE_BAG_SIZE}`);
  if (!Number.isInteger(BRUTES_PER_BAG) || BRUTES_PER_BAG < 1 || BRUTES_PER_BAG >= BRUTE_BAG_SIZE) {
    throw new Error(`BRUTES_PER_BAG is ${BRUTES_PER_BAG} of ${BRUTE_BAG_SIZE}`);
  }
  return BRUTE_BAG_SIZE;
}

/** How many of `assetIds` fall in each run of `size`, counted from the first. */
function brutesPerBag(assetIds: readonly string[], size: number): number[] {
  return Array.from({ length: Math.floor(assetIds.length / size) }, (_, bag) =>
    assetIds.slice(bag * size, (bag + 1) * size).filter((assetId) => assetId === BRUTE.assetId).length,
  );
}

/** The model of each of a new game's first `count` enemies, in spawn order; the game has no tower, so none dies. */
function spawnOrder(count: number, seed = SEED): string[] {
  const world = newGameWithoutTower(seed);
  const order: string[] = [];
  const seen = new Set<Entity>();
  while (order.length < count) {
    step(world);
    for (const [entity, assetId] of enemyAssets(world)) {
      if (seen.has(entity)) continue;
      seen.add(entity);
      order.push(assetId);
    }
  }
  return order;
}

function newGame(seed = SEED): World {
  const world = createWorld({ seed });
  setupGame(world);
  return world;
}

/** A new game with its tower removed, so every enemy walks the whole lane and leaks. */
function newGameWithoutTower(seed = SEED): World {
  const world = newGame(seed);
  const towers = [...world.query(Renderable)].filter(([, { assetId }]) => assetId === 'tower.basic');
  expect(towers).toHaveLength(1);
  for (const [tower] of towers) world.destroy(tower);
  return world;
}

/** The table row an enemy was drawn from, by its model. Costs come from here, not from the entity's own `LeakCost`. */
function typeOf(assetId: string): EnemyType {
  const type = Object.values(ENEMY_TYPES).find((row) => row.assetId === assetId);
  if (type === undefined) throw new Error(`no enemy type for ${assetId}`);
  return type;
}

/** The model of every live enemy, by entity. */
function enemyAssets(world: World): Map<Entity, string> {
  return new Map([...world.query(Enemy, Renderable)].map(([entity, , { assetId }]) => [entity, assetId]));
}

function eventsOf<T extends GameEvent['type']>(world: World, type: T): Extract<GameEvent, { type: T }>[] {
  return selectEvents(world).filter((event): event is Extract<GameEvent, { type: T }> => event.type === type);
}

/**
 * Basic bolts a wave-1 brute takes: a bolt's block is half of it (under the `ARMOUR_BLOCK` cap), so each takes 2.5 off
 * the armour until it's gone, then 5 off health. Both divide evenly, so no bolt carries from armour into health.
 */
function bruteBolts(): { armour: number; health: number } {
  const armourPerBolt = TOWER_DAMAGE - Math.min(ARMOUR_BLOCK, TOWER_DAMAGE * ARMOUR_BLOCK_MAX_SHARE);
  expect(armourPerBolt).toBe(2.5);
  expect(BRUTE.armour % armourPerBolt).toBe(0);
  expect(BRUTE.health % TOWER_DAMAGE).toBe(0);
  return { armour: BRUTE.armour / armourPerBolt, health: BRUTE.health / TOWER_DAMAGE };
}

describe('brutes (#182, #183)', () => {
  it('makes the brute tougher and costlier to leak than a grunt, at the grunt’s pace', () => {
    // Guards the table itself: a brute with the grunt's health or leak cost would let every check below pass vacuously.
    expect(BRUTE.assetId).toBe('enemy.brute');
    expect(BRUTE.armour + BRUTE.health).toBeGreaterThan(GRUNT.armour + GRUNT.health);
    expect(BRUTE.meterFill).toBeGreaterThan(GRUNT.meterFill);
    expect(BRUTE.tilesPerSecond).toBe(GRUNT.tilesPerSecond);
    // Several bolts, so "dies on exactly the right bolt" means something.
    expect(bruteBolts().armour + bruteBolts().health).toBeGreaterThan(Math.ceil(GRUNT.health / TOWER_DAMAGE));
  });

  it('spawns BRUTES_PER_BAG brutes in each bag of BRUTE_BAG_SIZE enemies, at seeded places, each with its row’s stats', () => {
    const size = bagSize();
    const count = 6 * size;
    const world = newGameWithoutTower();
    type Spawned = { n: number; tick: number; assetId: string; health: unknown; armour: unknown; tilesPerSecond: unknown; meterFill: unknown };
    const spawned: Spawned[] = [];
    const seen = new Set<Entity>();
    const alive: number[] = [];
    while (spawned.length < count) {
      step(world);
      alive.push([...world.query(Enemy)].length);
      const { tick } = selectHud(world);
      for (const [entity, , { assetId }] of world.query(Enemy, Renderable)) {
        if (seen.has(entity)) continue;
        seen.add(entity);
        spawned.push({
          n: spawned.length + 1,
          tick,
          assetId,
          health: world.get(entity, Health),
          armour: world.get(entity, Armour),
          tilesPerSecond: world.get(entity, Speed)?.tilesPerSecond,
          meterFill: world.get(entity, LeakCost)?.fill,
        });
      }
    }

    // Each enemy on its wave's schedule (#274), with the stats of the row its model comes from and its wave's health and
    // armour, ramped alike (#645); a row without armour gives no `Armour`.
    const schedule = firstSpawns(count, clearAfter(alive), alive.length);
    expect(spawned).toEqual(
      spawned.map(({ n, assetId }) => {
        const type = typeOf(assetId);
        const { tick, wave } = schedule[n - 1] ?? { tick: -1, wave: -1 };
        const health = rampedHealth(type.health, wave);
        const armour = rampedHealth(type.armour, wave);
        return {
          n,
          tick,
          assetId: type.assetId,
          health: { current: health, max: health },
          armour: type.armour > 0 ? { current: armour, max: armour } : undefined,
          tilesPerSecond: type.tilesPerSecond,
          meterFill: type.meterFill,
        };
      }),
    );
    const assetIds = spawned.map(({ assetId }) => assetId);
    expect(new Set(assetIds)).toEqual(new Set([GRUNT.assetId, BRUTE.assetId]));
    expect(brutesPerBag(assetIds, size)).toEqual(Array.from({ length: count / size }, () => BRUTES_PER_BAG));
    // By chance, not by count: the brutes don't sit at the same place in every bag (#258).
    const places = new Set(assetIds.flatMap((assetId, i) => (assetId === BRUTE.assetId ? [i % size] : [])));
    expect(places.size).toBeGreaterThan(1);
  });

  it('restarts the mix with a new world: the same seed spawns the same sequence, and another seed a different one', () => {
    const count = 6 * bagSize();
    const first = spawnOrder(count);
    expect(spawnOrder(count)).toEqual(first);
    const order = spawnOrder(count, SEED + 1);
    expect(order).not.toEqual(first);
    expect(brutesPerBag(order, bagSize())).toEqual(brutesPerBag(first, bagSize()));
  });

  it('kills the first brute on exactly the bolt that takes its health to 0, and not one bolt sooner: 8, as before its armour (#645)', () => {
    const world = newGame();
    enqueueCommand(world, { type: 'placeTower', ...field(world, SECOND_TOWER) });
    let brute: Entity | undefined;
    const hits: { tick: number; damage: number; armourDamage: number; armourAfter: number | undefined; healthAfter: number | undefined }[] = [];
    const broken: number[] = [];
    let killed: Extract<GameEvent, { type: 'enemyKilled' }> | undefined;
    for (let i = 0; i < 36_000 && killed === undefined; i++) {
      step(world);
      brute ??= [...enemyAssets(world)].find(([, assetId]) => assetId === BRUTE.assetId)?.[0];
      if (brute === undefined) continue;
      const target = brute;
      for (const hit of eventsOf(world, 'enemyHit').filter((event) => event.entity === target)) {
        hits.push({
          tick: hit.tick,
          damage: hit.damage,
          armourDamage: hit.armourDamage,
          armourAfter: world.get(target, Armour)?.current,
          healthAfter: world.get(target, Health)?.current,
        });
      }
      // Each break, as the number of bolts landed by then.
      const breaks = eventsOf(world, 'armourBroken').filter((event) => event.entity === target).length;
      broken.push(...Array.from({ length: breaks }, () => hits.length));
      killed = eventsOf(world, 'enemyKilled').find((event) => event.entity === target);
      expect(eventsOf(world, 'enemyLeaked').map(({ entity }) => entity)).not.toContain(target);
    }
    if (brute === undefined || killed === undefined) throw new Error('the first brute was never killed');

    // The first brute spawns in wave 1, which has no health ramp (#274), so its row's armour and health are its own.
    const bolts = bruteBolts();
    // Exactly the 8 bolts its 40 health took before it had armour: as tough as it was against tower.basic.
    expect(bolts.armour + bolts.health).toBe(8);
    expect(hits).toHaveLength(bolts.armour + bolts.health);
    const armourPerBolt = BRUTE.armour / bolts.armour;
    // The armour bolts take no health, and the last of them breaks it, once.
    expect(hits.slice(0, bolts.armour)).toEqual(
      Array.from({ length: bolts.armour }, (_, i) => ({
        tick: expect.any(Number),
        damage: 0,
        armourDamage: armourPerBolt,
        armourAfter: BRUTE.armour - (i + 1) * armourPerBolt,
        healthAfter: BRUTE.health,
      })),
    );
    expect(broken).toEqual([bolts.armour]);
    // Then alive with exactly the health left after each bolt but the last; gone on the tick of the last.
    expect(hits.slice(bolts.armour, -1)).toEqual(
      Array.from({ length: bolts.health - 1 }, (_, i) => ({
        tick: expect.any(Number),
        damage: TOWER_DAMAGE,
        armourDamage: 0,
        armourAfter: 0,
        healthAfter: BRUTE.health - (i + 1) * TOWER_DAMAGE,
      })),
    );
    expect(hits.at(-1)).toEqual({ tick: killed.tick, damage: TOWER_DAMAGE, armourDamage: 0, armourAfter: undefined, healthAfter: undefined });
    expect(world.exists(brute)).toBe(false);
  });

  it('fills the volcano by a leaked brute’s row and a leaked grunt’s 1, and erupts', () => {
    const size = bagSize();
    const world = newGameWithoutTower();
    let assets = enemyAssets(world);
    let fill = selectVolcano(world).fill;
    let erupted: Extract<GameEvent, { type: 'volcanoErupted' }>[] = [];
    const leaked: { assetId: string; cost: number }[] = [];
    // Until 4 bags' worth have spawned, in waves, and leaked.
    for (let i = 0; leaked.length < 4 * size; i++) {
      if (i > 36_000) throw new Error(`only ${leaked.length} leaks`);
      step(world);
      const leaks = eventsOf(world, 'enemyLeaked');
      expect(leaks.length).toBeLessThanOrEqual(1);
      const volcano = selectVolcano(world);
      // An eruption on the tick used up its threshold: what the leak added is the change in fill plus that.
      const eruptions = eventsOf(world, 'volcanoErupted');
      erupted = [...erupted, ...eruptions];
      const usedUp = eruptions.reduce((sum, { threshold }) => sum + threshold, 0);
      for (const { entity } of leaks) leaked.push({ assetId: assets.get(entity) ?? 'unknown', cost: volcano.fill - fill + usedUp });
      if (leaks.length === 0) expect({ fill: volcano.fill, usedUp }).toEqual({ fill, usedUp: 0 });
      fill = volcano.fill;
      assets = enemyAssets(world);
    }

    expect(leaked.length).toBeGreaterThanOrEqual(4 * size);
    // Enemies leak in spawn order, as none are killed.
    expect(leaked.map(({ assetId }) => assetId)).toEqual(spawnOrder(leaked.length));
    for (const { assetId, cost } of leaked) expect(cost).toBe(typeOf(assetId).meterFill);
    expect(brutesPerBag(leaked.map(({ assetId }) => assetId), size).slice(0, 4)).toEqual([1, 1, 1, 1].map(() => BRUTES_PER_BAG));
    expect(GRUNT.meterFill).toBe(1);
    const { leaks } = selectHud(world);
    expect(leaks).toBe(leaked.length);
    // Every leak's fill is on the meter or used up by an eruption, and there was at least one.
    const usedUp = erupted.reduce((sum, { threshold }) => sum + threshold, 0);
    expect(fill + usedUp).toBe(leaked.reduce((sum, { cost }) => sum + cost, 0));
    expect(erupted.length).toBeGreaterThan(0);
    expect(selectVolcano(world).eruptions).toBe(erupted.length);
  });
});

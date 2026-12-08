import { describe, expect, it } from 'vitest';
import { enqueueCommand, type Command } from './commands.ts';
import { Deposit, Enemy, Extractor, Health, Selectable, Tower, TowerStats } from './components.ts';
import { ENEMY_TYPES, MINE_INTERVAL_TICKS, MINE_YIELD, TICK_RATE, TOWER_DAMAGE, TOWER_FIRE_INTERVAL_TICKS, TOWER_LANDING_TICKS, TOWER_RANGE, TOWER_TIERS, type TowerTierId } from './config.ts';
import type { Entity, World } from './ecs/world.ts';
import type { GameEvent } from './events.ts';
import { selectClock, selectEvents, selectSelection } from './selectors.ts';
import { setupGame } from './setup.ts';
import { addEnemy, addTower, field, FIELD, fieldWorld, MAP_DEPOSITS, START_DEPOSITS, START_LANE, START_TOWER_TILE, startDeposit, stepN } from './systems/testing.ts';
import { tierStats } from './utils/tower.ts';
import { createWorld, step } from './world.ts';

/** What an `UpgradeView` to `tier` should show: its row's cost and its numbers from `tierStats`. */
function upgradeNumbers(tier: TowerTierId): { cost: number; damage: number; shotsPerSecond: number; range: number } {
  const stats = tierStats(tier);
  return { cost: TOWER_TIERS[tier].cost, damage: stats.damage, shotsPerSecond: TICK_RATE / stats.fireIntervalTicks, range: stats.range };
}

/** Three tiles short of the start lane's exit: in the start region, out of the fog (#455). */
const IN_START = START_LANE.length - 3;

/** Free grass in the start region, off the lane: where the player builds a tower. */
const BUILT_TILE = field(5, 3);

function startingTower(world: World): Entity {
  const [[entity] = []] = [...world.query(Tower)];
  if (entity === undefined) throw new Error('no tower');
  return entity;
}

function only(world: World, def: typeof Extractor): Entity {
  const [[entity] = [], ...more] = [...world.query(def)];
  if (entity === undefined || more.length > 0) throw new Error(`expected one ${def.name}`);
  return entity;
}

function buildMine(world: World): Entity {
  const [{ tile } = { tile: { x: -1, y: -1 } }] = START_DEPOSITS;
  enqueueCommand(world, { type: 'placeMine', x: tile.x, y: tile.y });
  step(world);
  return only(world, Extractor);
}

function select(world: World, entity: Entity | null): void {
  enqueueCommand(world, { type: 'select', entity });
  step(world);
}

describe('selection', () => {
  it('marks the starting tower and every spawned enemy Selectable', () => {
    const world = createWorld({ seed: 1 });
    setupGame(world);
    // Long enough for the spawner to have produced enemies.
    for (let i = 0; i < 300; i++) step(world);

    expect(world.has(startingTower(world), Selectable)).toBe(true);
    const enemies = [...world.query(Enemy)];
    expect(enemies.length).toBeGreaterThan(0);
    expect(enemies.every(([entity]) => world.has(entity, Selectable))).toBe(true);
  });

  it('starts with nothing selected, in every new world', () => {
    const world = createWorld({ seed: 1 });
    setupGame(world);
    select(world, startingTower(world));
    expect(selectSelection(world)).not.toBeNull();

    const restarted = createWorld({ seed: 1 });
    setupGame(restarted);
    expect(selectSelection(restarted)).toBeNull();
  });

  it('selects a Selectable tower, with its position and range, and emits no event', () => {
    const world = createWorld({ seed: 1 });
    setupGame(world);
    const tower = startingTower(world);

    select(world, tower);

    expect(selectSelection(world)).toMatchObject({ entity: tower, x: START_TOWER_TILE.x + 0.5, y: START_TOWER_TILE.y + 0.5, range: TOWER_RANGE });
    // The step that applied the select is also tick 1, which starts wave 1.
    expect(selectEvents(world).filter(({ type }) => type !== 'waveStarted')).toEqual([]);
  });

  it('moves the selection to another Selectable entity, and null deselects', () => {
    const world = createWorld({ seed: 1 });
    const first = addTower(world, FIELD.x + 1.5, FIELD.y + 1.5, { range: 2 });
    const second = addTower(world, FIELD.x + 3.5, FIELD.y + 4.5, { range: 5 });
    world.add(first, Selectable, {});
    world.add(second, Selectable, {});

    select(world, first);
    expect(selectSelection(world)?.entity).toBe(first);
    select(world, second);
    expect(selectSelection(world)).toMatchObject({ entity: second, x: FIELD.x + 3.5, y: FIELD.y + 4.5, range: 5 });
    select(world, null);
    expect(selectSelection(world)).toBeNull();
  });

  it('ignores an entity without Selectable, leaving the selection as it was', () => {
    const world = createWorld({ seed: 1 });
    setupGame(world);
    const tower = startingTower(world);
    const unmarkedEnemy = addEnemy(world, IN_START, 1);
    world.remove(unmarkedEnemy, Selectable);
    const unmarkedTower = addTower(world, FIELD.x + 2.5, FIELD.y + 2.5);

    select(world, unmarkedEnemy);
    expect(selectSelection(world)).toBeNull();

    select(world, tower);
    select(world, unmarkedEnemy);
    select(world, unmarkedTower);
    select(world, 9999);
    expect(selectSelection(world)?.entity).toBe(tower);
  });

  it('applies in a paused step', () => {
    const world = createWorld({ seed: 1 });
    setupGame(world);
    enqueueCommand(world, { type: 'togglePause' });
    step(world);
    step(world);
    const { tick } = selectClock(world);

    select(world, startingTower(world));

    expect(selectClock(world)).toMatchObject({ paused: true, tick });
    expect(selectSelection(world)?.entity).toBe(startingTower(world));
  });

  it('reads null for a selected entity that lost Selectable or was destroyed', () => {
    const world = createWorld({ seed: 1 });
    const lost = addTower(world, FIELD.x + 1.5, FIELD.y + 1.5);
    const destroyed = addTower(world, FIELD.x + 3.5, FIELD.y + 3.5);
    world.add(lost, Selectable, {});
    world.add(destroyed, Selectable, {});

    select(world, lost);
    world.remove(lost, Selectable);
    expect(selectSelection(world)).toBeNull();

    select(world, destroyed);
    world.destroy(destroyed);
    expect(selectSelection(world)).toBeNull();
  });

  it("gives a selected enemy's type, current health and speed, and no tower fields", () => {
    const world = createWorld({ seed: 1 });
    const enemy = addEnemy(world, IN_START, 1.25);

    select(world, enemy);
    expect(selectSelection(world)).toMatchObject({
      entity: enemy,
      range: null,
      stats: null,
      enemy: { type: 'grunt', health: ENEMY_TYPES.grunt.health, maxHealth: ENEMY_TYPES.grunt.health, tilesPerSecond: 1.25 },
    });

    const health = world.get(enemy, Health);
    if (health === undefined) throw new Error('no Health');
    health.current = 3;
    const before = selectSelection(world);
    step(world);
    const after = selectSelection(world);
    expect(after?.enemy?.health).toBe(3);
    // Read each call: it walked, and the view moved with it.
    expect(after?.x).not.toBe(before?.x);
  });

  it('gives enemy null for a tower', () => {
    const world = createWorld({ seed: 1 });
    setupGame(world);
    select(world, startingTower(world));
    expect(selectSelection(world)?.enemy).toBeNull();
  });

  it('reads null once the selected enemy dies or leaks, and selecting still works after', () => {
    const world = createWorld({ seed: 1 });
    setupGame(world);
    const dying = addEnemy(world, IN_START, 1);
    select(world, dying);
    const health = world.get(dying, Health);
    if (health === undefined) throw new Error('no Health');
    health.current = 0;
    step(world);
    expect(selectEvents(world)).toContainEqual(expect.objectContaining({ type: 'enemyKilled', entity: dying }));
    expect(selectSelection(world)).toBeNull();

    // One tick (1/60 tile at 1 tile/s) short of the end after the select step, so it leaks on the step after.
    const leaking = addEnemy(world, START_LANE.length - 0.02, 1);
    select(world, leaking);
    expect(selectSelection(world)?.entity).toBe(leaking);
    step(world);
    expect(selectEvents(world)).toContainEqual(expect.objectContaining({ type: 'enemyLeaked', entity: leaking }));
    expect(selectSelection(world)).toBeNull();

    select(world, startingTower(world));
    expect(selectSelection(world)?.entity).toBe(startingTower(world));
    select(world, null);
    expect(selectSelection(world)).toBeNull();
  });

  it("gives a selected tower's stats: its record, and its numbers from its own Tower data", () => {
    const world = createWorld({ seed: 1 });
    setupGame(world);
    const tower = startingTower(world);
    select(world, tower);
    expect(selectSelection(world)?.stats).toEqual({
      kills: 0,
      damageDealt: 0,
      damage: TOWER_DAMAGE,
      armourDamage: 2.5,
      onHit: null,
      shotsPerSecond: TICK_RATE / TOWER_FIRE_INTERVAL_TICKS,
      range: TOWER_RANGE,
      starter: true,
      type: 'basic',
      targeting: 'furthest',
      tier: 'basic',
      level: 1,
      upgrades: [
        {
          to: 'basic.2',
          level: 2,
          ...upgradeNumbers('basic.2'),
          armourDamage: 5,
          onHit: null,
          check: { ok: false, reason: 'gold' },
        },
      ],
    });

    // Its numbers and target rule are its own Tower data, and its level and type are its tier's: neither is looked up
    // from the other.
    const other = addTower(world, FIELD.x + 3.5, FIELD.y + 4.5, {
      tier: 'basic.2',
      damage: 7,
      fireIntervalTicks: 20,
      range: 3,
      targeting: 'uncorrodedArmourFirst',
    });
    world.add(other, Selectable, {});
    world.add(other, TowerStats, { kills: 2, damageDealt: 25 });
    select(world, other);
    expect(selectSelection(world)?.stats).toEqual({
      kills: 2,
      damageDealt: 25,
      damage: 7,
      // A 7 hit's block is half of it, under the 5 cap.
      armourDamage: 3.5,
      onHit: null,
      shotsPerSecond: 3,
      range: 3,
      starter: false,
      type: 'basic',
      targeting: 'uncorrodedArmourFirst',
      tier: 'basic.2',
      level: 2,
      upgrades: [],
    });
  });

  it('marks only the starting tower as the starter, not a tower the player builds; both are tier 1', () => {
    const world = fieldWorld();
    setupGame(world);
    const starting = startingTower(world);
    enqueueCommand(world, { type: 'placeTower', x: BUILT_TILE.x, y: BUILT_TILE.y });
    stepN(world, TOWER_LANDING_TICKS + 2);
    const built = [...world.query(Tower)].map(([entity]) => entity).find((entity) => entity !== starting);
    if (built === undefined) throw new Error('the tower was not built');

    select(world, starting);
    expect(selectSelection(world)?.stats).toMatchObject({ starter: true, tier: 'basic', level: 1 });
    select(world, built);
    expect(selectSelection(world)?.stats).toMatchObject({ starter: false, tier: 'basic', level: 1 });
  });

  it('makes every deposit Selectable, in every new world', () => {
    for (let run = 0; run < 2; run++) {
      const world = createWorld({ seed: 1 });
      setupGame(world);
      const deposits = [...world.query(Deposit)];
      expect(deposits).toHaveLength(MAP_DEPOSITS.length);
      expect(deposits.every(([entity]) => world.has(entity, Selectable))).toBe(true);
    }
  });

  it("gives a free deposit's resource, unmined, and no other view", () => {
    const world = createWorld({ seed: 1 });
    setupGame(world);
    const deposit = startDeposit(world);
    const [{ tile } = { tile: { x: -1, y: -1 } }] = START_DEPOSITS;

    select(world, deposit);
    expect(selectSelection(world)).toEqual({
      entity: deposit,
      x: tile.x + 0.5,
      y: tile.y + 0.5,
      range: null,
      stats: null,
      enemy: null,
      deposit: { resource: 'gold', mined: false },
      mine: null,
    });
  });

  it('keeps a selected deposit selected when a mine is built on it, and reads it mined', () => {
    const world = createWorld({ seed: 1 });
    setupGame(world);
    const deposit = startDeposit(world);
    select(world, deposit);

    buildMine(world);

    expect(selectSelection(world)).toMatchObject({ entity: deposit, deposit: { resource: 'gold', mined: true }, mine: null });
  });

  it("selects a built mine and gives its resource, yield and seconds per payout, with no range", () => {
    const world = createWorld({ seed: 1 });
    setupGame(world);
    const mine = buildMine(world);

    select(world, mine);
    expect(selectSelection(world)).toMatchObject({
      entity: mine,
      range: null,
      stats: null,
      enemy: null,
      deposit: null,
      mine: { resource: 'gold', amount: MINE_YIELD, secondsPerPayout: MINE_INTERVAL_TICKS / TICK_RATE },
    });
    expect(selectSelection(world)?.mine).toEqual({ resource: 'gold', amount: 1, secondsPerPayout: 5 });
  });

  it('gives deposit and mine null for a tower and an enemy', () => {
    const world = createWorld({ seed: 1 });
    setupGame(world);
    select(world, startingTower(world));
    expect(selectSelection(world)).toMatchObject({ deposit: null, mine: null });
    select(world, addEnemy(world, 2, 1));
    expect(selectSelection(world)).toMatchObject({ deposit: null, mine: null });
  });

  it('has no gameplay effect: a seeded run gives the same events with select commands mixed in', () => {
    function run(withSelect: boolean): GameEvent[] {
      const world = createWorld({ seed: 7 });
      setupGame(world);
      const tower = startingTower(world);
      const commands: Partial<Record<number, Command>> = withSelect
        ? { 50: { type: 'select', entity: tower }, 400: { type: 'select', entity: null }, 900: { type: 'select', entity: tower } }
        : {};
      const selectEnemyAt = withSelect ? new Set([150, 600, 1100]) : new Set<number>();
      const events: GameEvent[] = [];
      for (let tick = 0; tick < 1500; tick++) {
        if (tick === 200 || tick === 260) enqueueCommand(world, { type: 'togglePause' });
        const command = commands[tick];
        if (command !== undefined) enqueueCommand(world, command);
        if (selectEnemyAt.has(tick)) {
          const [[enemy] = []] = [...world.query(Enemy)];
          expect(enemy).toBeDefined();
          if (enemy !== undefined) enqueueCommand(world, { type: 'select', entity: enemy });
        }
        step(world);
        events.push(...selectEvents(world));
      }
      return events;
    }

    const plain = run(false);
    expect(plain.some((event) => event.type === 'enemyKilled')).toBe(true);
    expect(run(true)).toEqual(plain);
  });
});

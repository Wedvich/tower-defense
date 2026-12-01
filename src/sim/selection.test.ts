import { describe, expect, it } from 'vitest';
import { enqueueCommand, type Command } from './commands.ts';
import { Enemy, Selectable, Tower, TowerStats } from './components.ts';
import { TICK_RATE, TOWER_DAMAGE, TOWER_FIRE_INTERVAL_TICKS, TOWER_RANGE, TOWER_TILE } from './config.ts';
import type { Entity, World } from './ecs/world.ts';
import type { GameEvent } from './events.ts';
import { selectClock, selectEvents, selectSelection } from './selectors.ts';
import { setupGame } from './setup.ts';
import { addEnemy, addTower } from './systems/testing.ts';
import { createWorld, step } from './world.ts';

function startingTower(world: World): Entity {
  const [[entity] = []] = [...world.query(Tower)];
  if (entity === undefined) throw new Error('no tower');
  return entity;
}

function select(world: World, entity: Entity | null): void {
  enqueueCommand(world, { type: 'select', entity });
  step(world);
}

describe('selection', () => {
  it('marks the starting tower Selectable and no enemy', () => {
    const world = createWorld({ seed: 1 });
    setupGame(world);
    // Long enough for the spawner to have produced enemies.
    for (let i = 0; i < 300; i++) step(world);

    expect(world.has(startingTower(world), Selectable)).toBe(true);
    const enemies = [...world.query(Enemy)];
    expect(enemies.length).toBeGreaterThan(0);
    expect(enemies.every(([entity]) => !world.has(entity, Selectable))).toBe(true);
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

    expect(selectSelection(world)).toMatchObject({ entity: tower, x: TOWER_TILE.x + 0.5, y: TOWER_TILE.y + 0.5, range: TOWER_RANGE });
    expect(selectEvents(world)).toEqual([]);
  });

  it('moves the selection to another Selectable entity, and null deselects', () => {
    const world = createWorld({ seed: 1 });
    const first = addTower(world, 1.5, 1.5, { range: 2 });
    const second = addTower(world, 3.5, 4.5, { range: 5 });
    world.add(first, Selectable, {});
    world.add(second, Selectable, {});

    select(world, first);
    expect(selectSelection(world)?.entity).toBe(first);
    select(world, second);
    expect(selectSelection(world)).toMatchObject({ entity: second, x: 3.5, y: 4.5, range: 5 });
    select(world, null);
    expect(selectSelection(world)).toBeNull();
  });

  it('ignores an entity without Selectable, leaving the selection as it was', () => {
    const world = createWorld({ seed: 1 });
    setupGame(world);
    const tower = startingTower(world);
    const enemy = addEnemy(world, 0, 1);
    const unmarkedTower = addTower(world, 2.5, 2.5);

    select(world, enemy);
    expect(selectSelection(world)).toBeNull();

    select(world, tower);
    select(world, enemy);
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
    const lost = addTower(world, 1.5, 1.5);
    const destroyed = addTower(world, 3.5, 3.5);
    world.add(lost, Selectable, {});
    world.add(destroyed, Selectable, {});

    select(world, lost);
    world.remove(lost, Selectable);
    expect(selectSelection(world)).toBeNull();

    select(world, destroyed);
    world.destroy(destroyed);
    expect(selectSelection(world)).toBeNull();
  });

  it('gives range null for a Selectable entity without Tower', () => {
    const world = createWorld({ seed: 1 });
    const enemy = addEnemy(world, 0, 1);
    world.add(enemy, Selectable, {});

    select(world, enemy);

    expect(selectSelection(world)).toMatchObject({ entity: enemy, range: null, stats: null });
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
      shotsPerSecond: TICK_RATE / TOWER_FIRE_INTERVAL_TICKS,
      range: TOWER_RANGE,
    });

    const other = addTower(world, 3.5, 4.5, { damage: 7, fireIntervalTicks: 20, range: 3 });
    world.add(other, Selectable, {});
    world.add(other, TowerStats, { kills: 2, damageDealt: 25 });
    select(world, other);
    expect(selectSelection(world)?.stats).toEqual({ kills: 2, damageDealt: 25, damage: 7, shotsPerSecond: 3, range: 3 });
  });

  it('has no gameplay effect: a seeded run gives the same events with select commands mixed in', () => {
    function run(withSelect: boolean): GameEvent[] {
      const world = createWorld({ seed: 7 });
      setupGame(world);
      const tower = startingTower(world);
      const commands: Partial<Record<number, Command>> = withSelect
        ? { 50: { type: 'select', entity: tower }, 400: { type: 'select', entity: null }, 900: { type: 'select', entity: tower } }
        : {};
      const events: GameEvent[] = [];
      for (let tick = 0; tick < 1500; tick++) {
        if (tick === 200 || tick === 260) enqueueCommand(world, { type: 'togglePause' });
        const command = commands[tick];
        if (command !== undefined) enqueueCommand(world, command);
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

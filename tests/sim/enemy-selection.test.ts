import { describe, expect, it } from 'vitest';
import { Enemy } from '../../src/sim/components.ts';
import { ENEMY_TYPES, TOWER_DAMAGE } from '../../src/sim/config.ts';
import {
  createWorld,
  enqueueCommand,
  Renderable,
  selectEvents,
  selectSelection,
  setupGame,
  step,
  type Entity,
  type GameEvent,
  type World,
} from '../../src/sim/index.ts';
import { unlockAll } from './startMap.ts';

// Selected enemies from spawn to death or leak, from #233 (sim: #232, epic #230), seed 1. Enemies spawn in the fog, where
// they can't be selected (#455), so every region is unlocked to follow one from its spawn.
const SEED = 1;
const GRUNT = ENEMY_TYPES.grunt;
const BRUTE = ENEMY_TYPES.brute;
/** Longer than any enemy takes to walk the whole lane or die on it. */
const LIFETIME_TICKS = 6_000;

function newGame(): World {
  const world = createWorld({ seed: SEED });
  setupGame(world);
  unlockAll(world);
  return world;
}

/** A new game with its tower removed, so every enemy walks the whole lane and leaks. */
function newGameWithoutTower(): World {
  const world = newGame();
  const towers = [...world.query(Renderable)].filter(([, { assetId }]) => assetId === 'tower.basic');
  expect(towers).toHaveLength(1);
  for (const [tower] of towers) world.destroy(tower);
  return world;
}

function select(world: World, entity: Entity | null): void {
  enqueueCommand(world, { type: 'select', entity });
  step(world);
}

/** Steps until the first enemy with model `assetId` has spawned and returns it; brutes come by chance (#258). */
function firstOfType(world: World, assetId: string): Entity {
  for (let i = 0; i < 36_000; i++) {
    for (const [entity, , { assetId: model }] of world.query(Enemy, Renderable)) if (model === assetId) return entity;
    step(world);
  }
  throw new Error(`no ${assetId} within 10 minutes`);
}

/** Steps until the `n`th enemy (1-based) has spawned and returns it. */
function nthEnemy(world: World, n: number): Entity {
  const seen = new Set<Entity>();
  for (let i = 0; i < 600 * n; i++) {
    for (const [entity] of world.query(Enemy)) {
      seen.add(entity);
      if (seen.size === n) return entity;
    }
    step(world);
  }
  throw new Error(`no enemy #${n} within ${600 * n} ticks`);
}

function eventsOf<T extends GameEvent['type']>(world: World, type: T): Extract<GameEvent, { type: T }>[] {
  return selectEvents(world).filter((event): event is Extract<GameEvent, { type: T }> => event.type === type);
}

/** Steps until `done` holds for the step's events, checking the selection is still `enemy` after every earlier step. */
function stepUntil(world: World, enemy: Entity, done: (world: World) => boolean): void {
  for (let i = 0; i < LIFETIME_TICKS; i++) {
    step(world);
    if (done(world)) return;
    expect(selectSelection(world)?.entity).toBe(enemy);
  }
  throw new Error(`not done within ${LIFETIME_TICKS} ticks`);
}

describe('enemy selection', () => {
  it("drops the selected enemy's health in the view by each hit's damage, keeping its max health", () => {
    const world = newGame();
    const enemy = nthEnemy(world, 1);
    select(world, enemy);
    expect(selectSelection(world)?.enemy?.health).toBe(GRUNT.health);

    const healths: number[] = [];
    let health = GRUNT.health;
    stepUntil(world, enemy, (w) => {
      if (eventsOf(w, 'enemyKilled').some((event) => event.entity === enemy)) return true;
      const hits = eventsOf(w, 'enemyHit').filter((event) => event.entity === enemy);
      health -= hits.reduce((sum, { damage }) => sum + damage, 0);
      expect(selectSelection(w)?.enemy).toEqual({ type: 'grunt', health, maxHealth: GRUNT.health, armour: 0, maxArmour: 0, corrodedSeconds: null, tilesPerSecond: GRUNT.tilesPerSecond });
      if (hits.length > 0) healths.push(health);
      return false;
    });

    // A grunt survives hits before the one that kills it, each by the tower's damage.
    expect(healths.length).toBeGreaterThan(0);
    expect(healths).toEqual(healths.map((_, i) => GRUNT.health - (i + 1) * TOWER_DAMAGE));
  });

  it('reads null the step the selected enemy dies', () => {
    const world = newGame();
    const enemy = nthEnemy(world, 1);
    select(world, enemy);

    stepUntil(world, enemy, (w) => eventsOf(w, 'enemyKilled').some((event) => event.entity === enemy));
    expect(selectSelection(world)).toBeNull();
  });

  it('reads null the step the selected enemy leaks', () => {
    const world = newGameWithoutTower();
    const enemy = nthEnemy(world, 1);
    select(world, enemy);

    stepUntil(world, enemy, (w) => eventsOf(w, 'enemyLeaked').some((event) => event.entity === enemy));
    expect(selectSelection(world)).toBeNull();
  });

  it('selects a brute as a brute, with its own health, armour and speed', () => {
    const world = newGameWithoutTower();
    const brute = firstOfType(world, BRUTE.assetId);
    select(world, brute);

    expect(selectSelection(world)?.enemy).toEqual({
      type: 'brute',
      health: BRUTE.health,
      maxHealth: BRUTE.health,
      armour: BRUTE.armour,
      maxArmour: BRUTE.armour,
      corrodedSeconds: null,
      tilesPerSecond: BRUTE.tilesPerSecond,
    });
  });
});

import { describe, expect, it } from 'vitest';
import { Enemy } from '../../src/sim/components.ts';
import { ENEMY_TYPES } from '../../src/sim/config.ts';
import {
  createWorld,
  enqueueCommand,
  Position,
  selectEvents,
  selectHud,
  selectSelection,
  setupGame,
  step,
  Tower,
  type Entity,
  type GameEvent,
  type World,
} from '../../src/sim/index.ts';
import { field, unlockAll } from './startMap.ts';

// Acceptance criteria from #97 (design: #88, points 1 to 3), seed 1. Enemies spawn in the fog, where they can't be
// selected (#455), so every region is unlocked to select one as it spawns.
const SEED = 1;
const GRUNT = ENEMY_TYPES.grunt;

function newGame(): World {
  const world = createWorld({ seed: SEED });
  setupGame(world);
  unlockAll(world);
  return world;
}

function onlyTower(world: World): Entity {
  const towers = [...world.query(Tower)].map(([entity]) => entity);
  expect(towers).toHaveLength(1);
  const [tower] = towers;
  if (tower === undefined) throw new Error('no tower');
  return tower;
}

function select(world: World, entity: Entity | null): void {
  enqueueCommand(world, { type: 'select', entity });
  step(world);
}

/** Steps until the first enemy has spawned and returns it. */
function firstEnemy(world: World): Entity {
  for (let i = 0; i < 600; i++) {
    const [first] = [...world.query(Enemy)];
    if (first !== undefined) return first[0];
    step(world);
  }
  throw new Error('no enemy within 600 ticks');
}

describe('selection', () => {
  it('starts a new world with nothing selected', () => {
    expect(selectSelection(newGame())).toBeNull();
  });

  it('selects the starting tower, with its position, range 4.5 and fresh stats', () => {
    const world = newGame();
    const tower = onlyTower(world);
    select(world, tower);
    expect(selectSelection(world)).toEqual({
      entity: tower,
      ...field(world, { x: 3.5, y: 12.5 }),
      range: 4.5,
      stats: {
        kills: 0,
        damageDealt: 0,
        damage: 5,
        armourDamage: 2.5,
        onHit: null,
        shotsPerSecond: expect.closeTo(1.18, 2),
        range: 4.5,
        starter: true,
        type: 'basic',
        targeting: 'furthest',
        tier: 'basic',
        level: 1,
        // 50 starting gold is short of tier 2's 60.
        upgrades: [{ to: 'basic.2', level: 2, cost: 60, damage: 10, armourDamage: 5, onHit: null, shotsPerSecond: expect.closeTo(1.18, 2), range: 5.5, check: { ok: false, reason: 'gold' } }],
      },
      enemy: null,
      deposit: null,
      mine: null,
    });
  });

  it("grows the selected tower's kills and damage dealt as it kills, the same way for the same seed", () => {
    function play(): { hudKills: number; selection: ReturnType<typeof selectSelection> } {
      const world = newGame();
      select(world, onlyTower(world));
      for (let i = 0; i < 3000; i++) step(world);
      return { hudKills: selectHud(world).kills, selection: selectSelection(world) };
    }

    const run = play();
    expect(run.hudKills).toBeGreaterThan(0);
    expect(run.selection?.stats?.kills).toBe(run.hudKills);
    expect(run.selection?.stats?.damageDealt).toBeGreaterThan(run.hudKills);
    expect(play()).toEqual(run);
  });

  it('selects an enemy, with its type, health, max health and speed, and no tower range or stats (#232)', () => {
    const world = newGame();
    const enemy = firstEnemy(world);

    select(world, enemy);
    const position = world.get(enemy, Position);
    expect(selectSelection(world)).toEqual({
      entity: enemy,
      x: position?.x,
      y: position?.y,
      range: null,
      stats: null,
      enemy: { type: 'grunt', health: GRUNT.health, maxHealth: GRUNT.health, armour: 0, maxArmour: 0, corrodedSeconds: null, tilesPerSecond: GRUNT.tilesPerSecond },
      deposit: null,
      mine: null,
    });
  });

  it('switches from an enemy to the tower, and back to nothing', () => {
    const world = newGame();
    const enemy = firstEnemy(world);
    const tower = onlyTower(world);

    select(world, enemy);
    expect(selectSelection(world)?.entity).toBe(enemy);

    select(world, tower);
    expect(selectSelection(world)).toMatchObject({ entity: tower, range: 4.5, enemy: null });
    expect(selectSelection(world)?.stats).not.toBeNull();

    select(world, enemy);
    expect(selectSelection(world)?.entity).toBe(enemy);

    select(world, null);
    expect(selectSelection(world)).toBeNull();
  });

  it('deselects with select null', () => {
    const world = newGame();
    select(world, onlyTower(world));
    select(world, null);
    expect(selectSelection(world)).toBeNull();
  });

  it('applies select while paused, without running a tick', () => {
    const world = newGame();
    const tower = onlyTower(world);
    enqueueCommand(world, { type: 'togglePause' });
    step(world);
    const { tick, paused } = selectHud(world);
    expect(paused).toBe(true);

    select(world, tower);
    expect(selectSelection(world)?.entity).toBe(tower);
    expect(selectHud(world).tick).toBe(tick);

    select(world, null);
    expect(selectSelection(world)).toBeNull();
    expect(selectHud(world).tick).toBe(tick);
  });

  it("doesn't change a seeded run's gameplay events over 5000 ticks of select commands", () => {
    const plain = newGame();
    const selecting = newGame();
    const tower = onlyTower(selecting);
    const plainEvents: GameEvent[] = [];
    const selectingEvents: GameEvent[] = [];
    let enemySelects = 0;

    for (let i = 0; i < 5_000; i++) {
      // Tower, enemy, nothing: every kind of select, spread over the run.
      if (i % 97 === 0) enqueueCommand(selecting, { type: 'select', entity: tower });
      if (i % 131 === 0) {
        const [enemy] = [...selecting.query(Enemy)];
        if (enemy !== undefined) {
          enqueueCommand(selecting, { type: 'select', entity: enemy[0] });
          enemySelects++;
        }
      }
      if (i % 211 === 0) enqueueCommand(selecting, { type: 'select', entity: null });
      step(plain);
      step(selecting);
      plainEvents.push(...selectEvents(plain));
      selectingEvents.push(...selectEvents(selecting));
    }

    expect(enemySelects).toBeGreaterThan(0);
    expect(plainEvents.some((event) => event.type === 'enemyKilled')).toBe(true);
    expect(selectingEvents).toEqual(plainEvents);
    expect(selectHud(selecting)).toEqual(selectHud(plain));
  });
});

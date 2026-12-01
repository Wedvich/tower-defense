import { describe, expect, it } from 'vitest';
import { Enemy } from '../../src/sim/components.ts';
import {
  createWorld,
  enqueueCommand,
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

// Acceptance criteria from #97 (design: #88, points 1 to 3), seed 1.
const SEED = 1;

function newGame(): World {
  const world = createWorld({ seed: SEED });
  setupGame(world);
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
      x: 6.5,
      y: 6.5,
      range: 4.5,
      stats: { kills: 0, damageDealt: 0, damage: 5, shotsPerSecond: expect.closeTo(1.18, 2), range: 4.5 },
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

  it('ignores selecting an enemy, keeping what was selected', () => {
    const world = newGame();
    const enemy = firstEnemy(world);

    select(world, enemy);
    expect(selectSelection(world)).toBeNull();

    const tower = onlyTower(world);
    select(world, tower);
    select(world, enemy);
    expect(selectSelection(world)?.entity).toBe(tower);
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

    for (let i = 0; i < 5_000; i++) {
      // Tower, enemy (ignored), nothing: every kind of select, spread over the run.
      if (i % 97 === 0) enqueueCommand(selecting, { type: 'select', entity: tower });
      if (i % 131 === 0) {
        const [enemy] = [...selecting.query(Enemy)];
        if (enemy !== undefined) enqueueCommand(selecting, { type: 'select', entity: enemy[0] });
      }
      if (i % 211 === 0) enqueueCommand(selecting, { type: 'select', entity: null });
      step(plain);
      step(selecting);
      plainEvents.push(...selectEvents(plain));
      selectingEvents.push(...selectEvents(selecting));
    }

    expect(plainEvents.some((event) => event.type === 'enemyKilled')).toBe(true);
    expect(selectingEvents).toEqual(plainEvents);
    expect(selectHud(selecting)).toEqual(selectHud(plain));
  });
});

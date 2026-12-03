import { describe, expect, it } from 'vitest';
import { STARTING_GOLD, TOWER_COST, TOWER_LANDING_TICKS, TOWER_RANGE } from '../../src/sim/config.ts';
import {
  createWorld,
  Enemy,
  enqueueCommand,
  Landing,
  Position,
  selectBuild,
  selectClock,
  selectEvents,
  selectHud,
  selectSelection,
  Selectable,
  setupGame,
  step,
  Tower,
  type Command,
  type Entity,
  type GameEvent,
  type Point,
  type World,
} from '../../src/sim/index.ts';
import { field } from './startMap.ts';

// Acceptance criteria from #99, seed 1 and the default map. The spec for the same-step pause case is PR #125's,
// which the tech lead adopted over #99's last criterion.
const SEED = 1;
/** Gold left once the starting budget has bought a tower. */
const SPENT = STARTING_GOLD - TOWER_COST;
/** Beside the west lane where it enters the start region; every new world has this map. */
const BY_THE_ENTRANCE: Point = field(createWorld({ seed: SEED }), { x: 1, y: 14 });
/** Running steps from the first one that advances the drop to the one that lands it. */
const DROP_STEPS = TOWER_LANDING_TICKS + 1;

function newGame(): World {
  const world = createWorld({ seed: SEED });
  setupGame(world);
  return world;
}

function send(world: World, ...commands: Command[]): void {
  for (const command of commands) enqueueCommand(world, command);
  step(world);
}

function steps(world: World, n: number): GameEvent[] {
  const events: GameEvent[] = [];
  for (let i = 0; i < n; i++) {
    step(world);
    events.push(...selectEvents(world));
  }
  return events;
}

function landings(events: readonly GameEvent[]): GameEvent[] {
  return events.filter((event) => event.type === 'towerLanded');
}

function pending(world: World): Entity {
  const tower = selectBuild(world).pending;
  if (tower === null) throw new Error('no pending tower');
  return tower.entity;
}

function elapsed(world: World, tower: Entity): number | undefined {
  return world.get(tower, Landing)?.elapsedTicks;
}

/**
 * A tower placed on BY_THE_ENTRANCE in a running step once the first grunt (spawned on tick 1) has walked into the start
 * region, so it is in range for the whole drop: pending until the next step starts its drop.
 */
function placedBesideTheFirstGrunt(): { world: World; tower: Entity } {
  const world = newGame();
  const entrance = field(world, { x: 0, y: 0 }).x;
  for (let i = 0; i < 1_200 && !gruntsAt(world).some(({ x }) => x >= entrance); i++) step(world);
  if (!gruntsAt(world).some(({ x }) => x >= entrance)) throw new Error('no grunt reached the start region');
  send(world, { type: 'placeTower', ...BY_THE_ENTRANCE });
  return { world, tower: pending(world) };
}

function gruntsAt(world: World): Point[] {
  return [...world.query(Enemy, Position)].map(([, , position]) => position);
}

/** A tower placed on BY_THE_ENTRANCE in the game's first, running step: pending until the next step starts its drop. */
function placedOnTickOne(): { world: World; tower: Entity } {
  const world = newGame();
  send(world, { type: 'placeTower', ...BY_THE_ENTRANCE });
  return { world, tower: pending(world) };
}

/** A tower placed on BY_THE_ENTRANCE while paused. */
function placedWhilePaused(): { world: World; tower: Entity } {
  const world = newGame();
  send(world, { type: 'togglePause' });
  send(world, { type: 'placeTower', ...BY_THE_ENTRANCE });
  return { world, tower: pending(world) };
}

describe('a placed tower landing (#99)', () => {
  it('drops for 22 running steps with a grunt in range, never targeting, firing or selectable, then lands once', () => {
    const { world, tower } = placedBesideTheFirstGrunt();
    const events: GameEvent[] = [];

    // Each drop step also tries to select the tower; `select` applies before Landing, so it never sees it landed.
    for (let i = 1; i <= TOWER_LANDING_TICKS; i++) {
      send(world, { type: 'select', entity: tower });
      events.push(...selectEvents(world));
      expect(elapsed(world, tower), `drop step ${i}`).toBe(i);
      expect(world.get(tower, Tower), `drop step ${i}`).toMatchObject({ target: null, aim: null, nextFireTick: 0 });
      expect(world.has(tower, Selectable)).toBe(false);
      expect(selectSelection(world)).toBeNull();
      const inRange = gruntsAt(world).some(({ x, y }) => Math.hypot(x - (BY_THE_ENTRANCE.x + 0.5), y - (BY_THE_ENTRANCE.y + 0.5)) <= TOWER_RANGE);
      expect(inRange, `drop step ${i}`).toBe(true);
    }
    expect(landings(events)).toEqual([]);

    const final = steps(world, 1);
    expect(world.has(tower, Landing)).toBe(false);
    expect(world.has(tower, Selectable)).toBe(true);
    expect(landings(final)).toEqual([
      { type: 'towerLanded', entity: tower, x: BY_THE_ENTRANCE.x + 0.5, y: BY_THE_ENTRANCE.y + 0.5, tick: selectClock(world).tick },
    ]);
    expect(world.get(tower, Tower)?.target).toBeNull();

    step(world);
    expect(world.get(tower, Tower)?.target).not.toBeNull();
    // Facing starts at 0, so the first shot waits for the turn; a second is plenty.
    steps(world, 60);
    expect(world.get(tower, Tower)?.nextFireTick).toBeGreaterThan(0);
    expect(landings(steps(world, 600))).toEqual([]);
  });

  it('lands after the same 22 running steps when paused mid-drop, and stays frozen while paused', () => {
    const { world, tower } = placedOnTickOne();
    steps(world, 10);
    expect(elapsed(world, tower)).toBe(10);

    send(world, { type: 'togglePause' }); // that step still runs: the pause is read when a step starts
    expect(elapsed(world, tower)).toBe(11);
    expect(landings(steps(world, 1_000))).toEqual([]);
    expect(elapsed(world, tower)).toBe(11);
    send(world, { type: 'cancelTower', entity: tower });
    expect(world.exists(tower)).toBe(true);
    expect(selectHud(world).gold).toBe(SPENT);

    send(world, { type: 'togglePause' }); // the resuming step is still paused
    expect(elapsed(world, tower)).toBe(11);
    const events = steps(world, DROP_STEPS - 11);
    expect(landings(events)).toMatchObject([{ type: 'towerLanded', entity: tower }]);
  });
});

describe('a tower placed while paused (#99)', () => {
  it('waits as pending through thousands of paused steps, then drops after unpause', () => {
    const { world, tower } = placedWhilePaused();
    expect(selectHud(world).gold).toBe(SPENT);

    steps(world, 5_000);
    expect(elapsed(world, tower)).toBe(0);
    expect(selectBuild(world).pending).toEqual({ entity: tower, tile: BY_THE_ENTRANCE });
    expect(world.get(tower, Tower)).toMatchObject({ target: null, nextFireTick: 0 });

    send(world, { type: 'togglePause' });
    const events = steps(world, DROP_STEPS);
    expect(landings(events)).toMatchObject([{ type: 'towerLanded', entity: tower }]);
    expect(selectBuild(world).pending).toBeNull();
  });

  it('is removed by cancelTower, which refunds the build and frees the tile', () => {
    const { world, tower } = placedWhilePaused();
    send(world, { type: 'cancelTower', entity: tower });

    expect(world.exists(tower)).toBe(false);
    expect(selectHud(world).gold).toBe(STARTING_GOLD);
    expect(selectBuild(world).pending).toBeNull();

    send(world, { type: 'placeTower', ...BY_THE_ENTRANCE });
    expect(selectHud(world).gold).toBe(SPENT);
    expect(selectBuild(world).pending?.tile).toEqual(BY_THE_ENTRANCE);
  });

  it('refunds once when cancelled twice in one step, and not again in the next', () => {
    const { world, tower } = placedWhilePaused();
    send(world, { type: 'cancelTower', entity: tower }, { type: 'cancelTower', entity: tower });
    expect(selectHud(world).gold).toBe(STARTING_GOLD);

    send(world, { type: 'cancelTower', entity: tower });
    expect(selectHud(world).gold).toBe(STARTING_GOLD);
  });

  it('can still be cancelled in the step that unpauses, which is itself paused', () => {
    const { world, tower } = placedWhilePaused();
    send(world, { type: 'togglePause' }, { type: 'cancelTower', entity: tower });

    expect(world.exists(tower)).toBe(false);
    expect(selectHud(world).gold).toBe(STARTING_GOLD);
  });

  it('ignores cancelTower once the drop has started and after landing', () => {
    const { world, tower } = placedWhilePaused();
    send(world, { type: 'togglePause' });
    step(world);
    expect(elapsed(world, tower)).toBe(1);

    send(world, { type: 'cancelTower', entity: tower });
    expect(world.exists(tower)).toBe(true);

    steps(world, DROP_STEPS);
    send(world, { type: 'cancelTower', entity: tower });
    expect(world.exists(tower)).toBe(true);
    expect(selectHud(world).gold).toBe(SPENT);
  });
});

describe('placing and pausing around the same step (#99, PR #125)', () => {
  it('leaves the tower pending and cancellable when both apply in the same running step', () => {
    const world = newGame();
    send(world, { type: 'placeTower', ...BY_THE_ENTRANCE }, { type: 'togglePause' });
    const tower = pending(world);

    steps(world, 100);
    expect(elapsed(world, tower)).toBe(0);
    send(world, { type: 'cancelTower', entity: tower });
    expect(world.exists(tower)).toBe(false);
    expect(selectHud(world).gold).toBe(STARTING_GOLD);
  });

  it('freezes the tower one tick into its drop, not cancellable, when the pause applies one step later', () => {
    const { world, tower } = placedOnTickOne();
    send(world, { type: 'togglePause' });

    steps(world, 100);
    expect(elapsed(world, tower)).toBe(1);
    expect(selectBuild(world).pending).toBeNull();
    send(world, { type: 'cancelTower', entity: tower });
    expect(world.exists(tower)).toBe(true);
    expect(selectHud(world).gold).toBe(SPENT);
  });
});

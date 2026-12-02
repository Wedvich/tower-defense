import { describe, expect, it } from 'vitest';
import { enqueueCommand, type Command } from '../commands.ts';
import { Landing as LandingComponent, Position, Selectable, Tower } from '../components.ts';
import { TICK_RATE, TOWER_COST, TOWER_DROP_GRAVITY, TOWER_DROP_HEIGHT, TOWER_LANDING_TICKS, fallTicks, type Point } from '../config.ts';
import type { Entity, World } from '../ecs/world.ts';
import type { GameEvent } from '../events.ts';
import { selectBuild, selectClock, selectEvents, selectHud, selectPlacement, selectSelection } from '../selectors.ts';
import { setupGame } from '../setup.ts';
import { Build } from '../singletons.ts';
import { createWorld, step } from '../world.ts';
import { GAMEPLAY_SYSTEMS } from './order.ts';
import { addEnemy, addTower, field, projectiles, stepN } from './testing.ts';

/** Off the path and the starting tower's tile. */
const FREE_TILE: Point = field(5, 3);

function newGame(): World {
  const world = createWorld({ seed: 1 });
  setupGame(world);
  return world;
}

function send(world: World, ...commands: Command[]): void {
  for (const command of commands) enqueueCommand(world, command);
  step(world);
}

function pause(world: World): void {
  send(world, { type: 'togglePause' });
}

/** Places a tower on FREE_TILE in a running step and returns it, still pending (the spawn applies at the step's end). */
function placeRunning(world: World): Entity {
  send(world, { type: 'placeTower', x: FREE_TILE.x, y: FREE_TILE.y });
  return placedTower(world);
}

function placedTower(world: World): Entity {
  const pending = selectBuild(world).pending;
  if (pending === null) throw new Error('nothing pending');
  return pending.entity;
}

function placedTowerOn(world: World, tile: Point): Entity {
  for (const [entity, , position] of world.query(LandingComponent, Position)) {
    if (Math.floor(position.x) === tile.x && Math.floor(position.y) === tile.y) return entity;
  }
  throw new Error('no tower landing there');
}

function landedEvents(world: World): GameEvent[] {
  return selectEvents(world).filter((event) => event.type === 'towerLanded');
}

describe('Landing', () => {
  it('runs right after the snapshots', () => {
    const names = GAMEPLAY_SYSTEMS.map((system) => system.name);
    expect(names[names.indexOf('SnapshotPitches') + 1]).toBe('Landing');
    expect(names.indexOf('Landing')).toBeLessThan(names.indexOf('Targeting'));
  });

  it('derives the drop duration from its height at a fixed gravity, √(2h/g) in whole ticks', () => {
    expect(TOWER_DROP_GRAVITY).toBeCloseTo(24.49, 2);
    expect(TOWER_LANDING_TICKS).toBe(fallTicks(TOWER_DROP_HEIGHT));
    expect(fallTicks(0.75)).toBe(15);
    // The original drop: 1.5 tiles in 0.35 s.
    expect(fallTicks(1.5)).toBe(Math.round(0.35 * TICK_RATE));
    // Quadruple the height, double the time.
    expect(fallTicks(3)).toBe(2 * fallTicks(0.75));
    expect(fallTicks(0)).toBe(0);
  });

  it('counts one tick per gameplay step, then lands on step durationTicks + 1: Selectable, no Landing, towerLanded', () => {
    expect(TOWER_LANDING_TICKS).toBe(15);
    const world = newGame();
    const tower = placeRunning(world);

    for (let elapsed = 1; elapsed <= TOWER_LANDING_TICKS; elapsed++) {
      step(world);
      expect(world.get(tower, LandingComponent)).toEqual({ elapsedTicks: elapsed, durationTicks: TOWER_LANDING_TICKS });
      expect(world.has(tower, Selectable)).toBe(false);
      expect(landedEvents(world)).toEqual([]);
    }

    step(world);
    expect(world.has(tower, LandingComponent)).toBe(false);
    expect(world.has(tower, Selectable)).toBe(true);
    expect(landedEvents(world)).toEqual([
      { type: 'towerLanded', entity: tower, x: FREE_TILE.x + 0.5, y: FREE_TILE.y + 0.5, tick: selectClock(world).tick },
    ]);

    stepN(world, 5);
    expect(landedEvents(world)).toEqual([]);
  });

  it('never applies to the starting tower', () => {
    const world = newGame();
    const [[starting] = []] = [...world.query(Tower)];
    if (starting === undefined) throw new Error('no starting tower');
    expect(world.has(starting, LandingComponent)).toBe(false);
    expect(world.has(starting, Selectable)).toBe(true);
  });
});

describe('a tower that is still landing', () => {
  it('neither targets nor fires, and does both from the step after it lands', () => {
    const world = createWorld({ seed: 1 });
    const { x, y } = field(5, 2.5);
    const tower = addTower(world, x, y, { range: 2 });
    world.add(tower, LandingComponent, { elapsedTicks: 0, durationTicks: 3 });
    addEnemy(world, 4, 0);

    stepN(world, 4);
    expect(world.has(tower, LandingComponent)).toBe(false);
    expect(world.get(tower, Tower)).toMatchObject({ target: null, aim: null });
    expect(projectiles(world)).toEqual([]);

    step(world);
    expect(world.get(tower, Tower)?.target).not.toBeNull();
    expect(projectiles(world)).toHaveLength(1);
  });

  it('counts as occupied, pending or dropping', () => {
    const world = newGame();
    world.singleton(Build).gold = 2 * TOWER_COST;
    pause(world);
    send(world, { type: 'placeTower', x: FREE_TILE.x, y: FREE_TILE.y });
    expect(selectPlacement(world, FREE_TILE)).toEqual({ ok: false, reason: 'occupied' });

    send(world, { type: 'placeTower', x: FREE_TILE.x, y: FREE_TILE.y });
    expect(selectHud(world).towersLeft).toBe(1);

    pause(world);
    step(world);
    expect(world.get(placedTowerOn(world, FREE_TILE), LandingComponent)?.elapsedTicks).toBe(1);
    expect(selectPlacement(world, FREE_TILE)).toEqual({ ok: false, reason: 'occupied' });
  });

  it('cannot be selected until it lands', () => {
    const world = newGame();
    const tower = placeRunning(world);

    send(world, { type: 'select', entity: tower });
    expect(selectSelection(world)).toBeNull();

    stepN(world, TOWER_LANDING_TICKS);
    send(world, { type: 'select', entity: tower });
    expect(selectSelection(world)?.entity).toBe(tower);
  });
});

describe('a tower placed while paused', () => {
  it('stays pending through any number of paused steps, then lands after unpause', () => {
    const world = newGame();
    pause(world);
    send(world, { type: 'placeTower', x: FREE_TILE.x, y: FREE_TILE.y });
    const tower = placedTower(world);

    stepN(world, 100);
    expect(world.get(tower, LandingComponent)?.elapsedTicks).toBe(0);
    expect(selectBuild(world).pending).toEqual({ entity: tower, tile: FREE_TILE });

    pause(world); // the resuming step itself is paused, so the landing starts on the next one
    expect(selectBuild(world).pending).not.toBeNull();
    step(world);
    expect(world.get(tower, LandingComponent)?.elapsedTicks).toBe(1);
    expect(selectBuild(world).pending).toBeNull();

    const events: GameEvent[] = [];
    for (let i = 0; i < TOWER_LANDING_TICKS; i++) {
      step(world);
      events.push(...landedEvents(world));
    }
    expect(events).toMatchObject([{ type: 'towerLanded', entity: tower }]);
  });

  it('places nothing pending in a new game', () => {
    expect(selectBuild(newGame()).pending).toBeNull();
  });
});

describe('cancelTower', () => {
  it('destroys a pending tower and refunds its full cost', () => {
    const world = newGame();
    pause(world);
    send(world, { type: 'placeTower', x: FREE_TILE.x, y: FREE_TILE.y });
    const tower = placedTower(world);
    expect(selectHud(world)).toMatchObject({ gold: 0, towersLeft: 0 });

    send(world, { type: 'cancelTower', entity: tower });

    expect(world.exists(tower)).toBe(false);
    expect(selectHud(world)).toMatchObject({ gold: TOWER_COST, towersLeft: 1 });
    expect(selectBuild(world).pending).toBeNull();
    expect(selectPlacement(world, FREE_TILE)).toEqual({ ok: true });
  });

  it('refunds once when the same tower is cancelled twice in one step', () => {
    const world = newGame();
    pause(world);
    send(world, { type: 'placeTower', x: FREE_TILE.x, y: FREE_TILE.y });
    const tower = placedTower(world);

    send(world, { type: 'cancelTower', entity: tower }, { type: 'cancelTower', entity: tower });

    expect(world.exists(tower)).toBe(false);
    expect(selectHud(world).towersLeft).toBe(1);
  });

  it('is ignored once the landing has started, on a landed tower, on the starting tower and on anything else', () => {
    const world = newGame();
    const [[starting] = []] = [...world.query(Tower)];
    if (starting === undefined) throw new Error('no starting tower');
    const tower = placeRunning(world);
    step(world);
    expect(world.get(tower, LandingComponent)?.elapsedTicks).toBe(1);

    send(world, { type: 'cancelTower', entity: tower });
    expect(world.exists(tower)).toBe(true);

    stepN(world, TOWER_LANDING_TICKS);
    expect(world.has(tower, LandingComponent)).toBe(false);
    const enemy = addEnemy(world, 1, 0);
    for (const entity of [tower, starting, enemy, 9999]) send(world, { type: 'cancelTower', entity });

    expect(world.exists(tower)).toBe(true);
    expect(world.exists(starting)).toBe(true);
    expect(world.exists(enemy)).toBe(true);
    expect(selectHud(world).towersLeft).toBe(0);
  });
});

describe('placeTower and togglePause applied in the same running step', () => {
  // #88 point 5 expected this tower to freeze one tick into its drop. It doesn't: the spawn is deferred to the end of
  // the step, after this step's Landing ran, and the next step is paused. So it waits as pending, like any tower
  // placed while paused.
  it('leaves the tower pending and cancellable, not one tick into its drop', () => {
    const world = newGame();
    send(world, { type: 'placeTower', x: FREE_TILE.x, y: FREE_TILE.y }, { type: 'togglePause' });
    const tower = placedTower(world);
    stepN(world, 10);

    expect(selectClock(world).paused).toBe(true);
    expect(world.get(tower, LandingComponent)?.elapsedTicks).toBe(0);

    send(world, { type: 'cancelTower', entity: tower });
    expect(world.exists(tower)).toBe(false);
    expect(selectHud(world).towersLeft).toBe(1);
  });

  it('freezes one tick into its drop when the pause applies in the step after the placement', () => {
    const world = newGame();
    const tower = placeRunning(world);
    pause(world);
    stepN(world, 10);

    expect(world.get(tower, LandingComponent)?.elapsedTicks).toBe(1);
    expect(selectBuild(world).pending).toBeNull();
    send(world, { type: 'cancelTower', entity: tower });
    expect(world.exists(tower)).toBe(true);
  });
});

// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createWorld,
  enqueueCommand,
  selectBuild,
  selectEvents,
  selectMap,
  selectPlacement,
  selectRegions,
  setupGame,
  step,
  type BuildKind,
  type Command,
  type Entity,
  type Point,
  type World,
} from '../sim/index.ts';
import { createCameraController, type CameraController, type CameraView } from './camera.ts';
import { createInput, type InputController, type PickResult } from './input.ts';
import { LONG_TEST_TIMEOUT_MS } from '../../tests/support/timeouts.ts';

const TOWER: Entity = 7;
const NOTHING: PickResult = { entity: null, tile: null };

describe('createInput', () => {
  let canvas: HTMLElement;
  let sent: Command[];
  let picks: { clientX: number; clientY: number }[];
  /** What the fake `pick` answers; tests change it to move things under the cursor. */
  let under: PickResult;
  let input: InputController;
  let world: World;

  beforeEach(() => {
    document.body.replaceChildren();
    canvas = document.createElement('canvas');
    document.body.append(canvas);
    sent = [];
    picks = [];
    under = NOTHING;
    world = createWorld({ seed: 1 });
    input = createInput(canvas, {
      send: (command) => sent.push(command),
      pick: (clientX, clientY) => {
        picks.push({ clientX, clientY });
        return under;
      },
      camera: cameraFor(world),
    });
    // The first update meets a new world; get past it so tests start from a steady frame.
    input.update(world);
  });

  afterEach(() => input.dispose());

  function move(clientX: number, clientY: number): void {
    canvas.dispatchEvent(new PointerEvent('pointermove', { clientX, clientY }));
  }

  function click(clientX: number, clientY: number, button = 0): void {
    canvas.dispatchEvent(new MouseEvent('click', { clientX, clientY, button, cancelable: true }));
  }

  function press(key: string): void {
    window.dispatchEvent(new KeyboardEvent('keydown', { key }));
  }

  it('records pointer moves and picks once per update at the last position', () => {
    under = { entity: TOWER, tile: { x: 6, y: 6 } };
    move(10, 20);
    move(30, 40);
    expect(picks).toEqual([]);

    expect(input.update(world)).toEqual({ hovered: TOWER, ghost: null });
    expect(picks).toEqual([{ clientX: 30, clientY: 40 }]);
  });

  it('re-picks every frame, so hover follows things moving under a still cursor', () => {
    move(30, 40);
    expect(input.update(world).hovered).toBeNull();

    under = { entity: TOWER, tile: { x: 6, y: 6 } };
    expect(input.update(world).hovered).toBe(TOWER);

    under = NOTHING;
    expect(input.update(world).hovered).toBeNull();
    expect(picks).toHaveLength(3);
  });

  it('hovers nothing and skips picking before the pointer enters or after it leaves', () => {
    under = { entity: TOWER, tile: { x: 6, y: 6 } };
    expect(input.update(world).hovered).toBeNull();
    expect(picks).toEqual([]);

    move(30, 40);
    expect(input.update(world).hovered).toBe(TOWER);
    canvas.dispatchEvent(new PointerEvent('pointerleave'));
    expect(input.update(world).hovered).toBeNull();
  });

  it('shows the pointer cursor only while a selectable entity is hovered', () => {
    move(30, 40);
    input.update(world);
    expect(canvas.style.cursor).toBe('');

    under = { entity: TOWER, tile: { x: 6, y: 6 } };
    input.update(world);
    expect(canvas.style.cursor).toBe('pointer');

    under = { entity: null, tile: { x: 1, y: 1 } };
    input.update(world);
    expect(canvas.style.cursor).toBe('');
  });

  it('selects the entity under a left click, picked at the click position', () => {
    under = { entity: TOWER, tile: { x: 6, y: 6 } };
    click(50, 60);
    expect(sent).toEqual([{ type: 'select', entity: TOWER }]);
    expect(picks).toEqual([{ clientX: 50, clientY: 60 }]);
  });

  it('deselects on a left click on empty ground or off the map', () => {
    under = { entity: null, tile: { x: 1, y: 1 } };
    click(50, 60);
    under = NOTHING;
    click(5000, 5000);
    expect(sent).toEqual([
      { type: 'select', entity: null },
      { type: 'select', entity: null },
    ]);
  });

  it('ignores clicks with other buttons', () => {
    under = { entity: TOWER, tile: { x: 6, y: 6 } };
    click(50, 60, 1);
    click(50, 60, 2);
    expect(sent).toEqual([]);
  });

  it('deselects on Escape when no tower is pending, and ignores other keys', () => {
    press('a');
    press('Escape');
    expect(sent).toEqual([{ type: 'select', entity: null }]);
  });

  it('suppresses the context menu on the canvas', () => {
    const event = new MouseEvent('contextmenu', { cancelable: true });
    canvas.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
  });

  it('resets hover and the cursor on a new world, then picks again the frame after', () => {
    under = { entity: TOWER, tile: { x: 6, y: 6 } };
    move(30, 40);
    input.update(world);
    picks = [];

    const restarted = createWorld({ seed: 1 });
    expect(input.update(restarted)).toEqual({ hovered: null, ghost: null });
    expect(canvas.style.cursor).toBe('');
    // Render last drew the old world, so its pick can't be trusted this frame.
    expect(picks).toEqual([]);

    expect(input.update(restarted).hovered).toBe(TOWER);
  });

  it('removes every listener and the cursor on dispose', () => {
    under = { entity: TOWER, tile: { x: 6, y: 6 } };
    move(30, 40);
    input.update(world);
    input.dispose();
    expect(canvas.style.cursor).toBe('');

    click(50, 60);
    press('Escape');
    const menu = new MouseEvent('contextmenu', { cancelable: true });
    canvas.dispatchEvent(menu);
    move(70, 80);
    picks = [];
    input.update(world);

    expect(sent).toEqual([]);
    expect(menu.defaultPrevented).toBe(false);
    // The move after dispose went unrecorded: the pick is still at the old position.
    expect(picks).toEqual([{ clientX: 30, clientY: 40 }]);
  });
});

describe('clicks on the fog', () => {
  let canvas: HTMLElement;
  let sent: Command[];
  let shown: (number | null)[];
  let under: PickResult;
  let input: InputController;
  let world: World;

  beforeEach(() => {
    document.body.replaceChildren();
    canvas = document.createElement('canvas');
    document.body.append(canvas);
    sent = [];
    shown = [];
    under = NOTHING;
    world = createWorld({ seed: 1 });
    setupGame(world);
    input = createInput(canvas, {
      send: (command) => sent.push(command),
      pick: () => under,
      camera: cameraFor(world),
      showRegion: (region) => shown.push(region),
    });
    input.update(world);
  });

  afterEach(() => input.dispose());

  function click(): void {
    canvas.dispatchEvent(new MouseEvent('click', { clientX: 50, clientY: 60, button: 0, cancelable: true }));
  }

  /** A tile inside the region at `index` of `selectRegions`. */
  function tileIn(index: number): Point {
    const region = selectRegions(world)[index] ?? fail(`no region ${index}`);
    return { x: region.x + 3, y: region.y + 5 };
  }

  const lockedIndex = (): number => selectRegions(world).findIndex((region) => !region.unlocked);
  const startIndex = (): number => selectMap(world).start;

  it('opens the region panel on the locked region under a click, and still deselects', () => {
    const locked = lockedIndex();
    under = { entity: null, tile: tileIn(locked) };
    click();
    expect(shown).toEqual([locked]);
    expect(sent).toEqual([{ type: 'select', entity: null }]);
  });

  it('closes it on a click on unlocked ground, on an entity or off the map', () => {
    under = { entity: null, tile: tileIn(startIndex()) };
    click();
    under = { entity: TOWER, tile: tileIn(startIndex()) };
    click();
    under = NOTHING;
    click();
    expect(shown).toEqual([null, null, null]);
  });

  it('closes it on Escape and when placement starts', () => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    input.startPlacement('tower');
    expect(shown).toEqual([null, null]);
  });

  it('opens nothing on a fog click while placing: the sim rejects building there', () => {
    input.startPlacement('tower');
    shown = [];
    under = { entity: null, tile: tileIn(lockedIndex()) };
    click();
    expect(shown).toEqual([]);
  });
});

describe('placement mode', () => {
  let canvas: HTMLElement;
  let sent: Command[];
  let under: PickResult;
  let input: InputController;
  let world: World;
  /** A tile `selectPlacement` allows, and one on the path it rejects. */
  let free: Point;
  let path: Point;

  beforeEach(() => {
    document.body.replaceChildren();
    canvas = document.createElement('canvas');
    document.body.append(canvas);
    sent = [];
    under = NOTHING;
    world = createWorld({ seed: 1 });
    setupGame(world);
    input = createInput(canvas, {
      send: (command) => {
        sent.push(command);
        enqueueCommand(world, command);
      },
      pick: () => under,
      camera: cameraFor(world),
    });
    input.update(world);
    free = firstTile(world, 'tower');
    path = selectMap(world).lanes[0]?.tiles[0] ?? fail('no path tiles');
  });

  afterEach(() => input.dispose());

  function hover(tile: Point | null, entity: Entity | null = null): void {
    under = { entity, tile };
    canvas.dispatchEvent(new PointerEvent('pointermove', { clientX: 1, clientY: 1 }));
  }

  function click(): void {
    canvas.dispatchEvent(new MouseEvent('click', { clientX: 1, clientY: 1, button: 0, cancelable: true }));
  }

  function rightClick(): MouseEvent {
    const event = new MouseEvent('contextmenu', { button: 2, cancelable: true });
    canvas.dispatchEvent(event);
    return event;
  }

  function press(key: string): void {
    window.dispatchEvent(new KeyboardEvent('keydown', { key }));
  }

  /** Pauses the game, so a placed tower stays pending, and forgets the commands sent so far. */
  function pause(): void {
    enqueueCommand(world, { type: 'togglePause' });
    step(world);
    sent = [];
  }

  /** Places on `free` while paused, so the tower stays pending. */
  function placePending(): void {
    pause();
    input.startPlacement('tower');
    hover(free);
    input.update(world);
    click();
    step(world);
    input.update(world);
    sent = [];
  }

  it('deselects and drops hover when placement starts', () => {
    hover({ x: 6, y: 6 }, TOWER);
    expect(input.update(world).hovered).toBe(TOWER);
    sent = [];

    input.startPlacement('tower');

    expect(input.placing).toBe('tower');
    expect(sent).toEqual([{ type: 'select', entity: null }]);
    expect(canvas.style.cursor).toBe('');
    expect(input.update(world).hovered).toBeNull();
  });

  it('tracks the ghost tile and its validity, with a matching cursor', () => {
    input.startPlacement('tower');

    hover(free, TOWER);
    expect(input.update(world)).toEqual({ hovered: null, ghost: { tile: free, valid: true, kind: 'tower', tower: 'basic' } });
    expect(canvas.style.cursor).toBe('crosshair');

    hover(path);
    expect(input.update(world)).toEqual({ hovered: null, ghost: { tile: path, valid: false, kind: 'tower', tower: 'basic' } });
    expect(canvas.style.cursor).toBe('not-allowed');

    hover(null);
    expect(input.update(world)).toEqual({ hovered: null, ghost: null });
    expect(canvas.style.cursor).toBe('');
  });

  it('returns the same view while the ghost stays put', () => {
    input.startPlacement('tower');
    hover(free);
    const first = input.update(world);
    expect(input.update(world)).toBe(first);
  });

  it('places on a valid tile and holds the ghost there until the tower spawns', () => {
    pause();
    input.startPlacement('tower');
    hover(free);
    input.update(world);
    sent = [];
    click();
    expect(sent).toEqual([{ type: 'placeTower', x: free.x, y: free.y, tower: 'basic' }]);

    // A frame with no step: still placing, and the ghost stays on the placed tile even as the cursor moves.
    hover(path);
    expect(input.update(world)).toEqual({ hovered: null, ghost: { tile: free, valid: true, kind: 'tower', tower: 'basic' } });
    expect(input.placing).toBe('tower');

    // A second click before the first applies sends nothing.
    hover(free);
    click();
    expect(sent).toHaveLength(1);

    step(world);
    expect(input.update(world).ghost).toBeNull();
    expect(input.placing).toBeNull();
    expect(selectBuild(world).pending?.tile).toEqual(free);
  });

  it('ends placement when a kill pays out in the placing step, even if the bounty hides the spend', () => {
    // A step whose kill pays enough that gold after spending and earning still affords as many towers as before:
    // detection by gold or towersLeft would miss this placement.
    const target = findHidingStep(free);
    const fresh = createWorld({ seed: 1 });
    setupWithSecondTower(fresh, free);
    for (let i = 0; i < target; i += 1) step(fresh);
    world = fresh;
    input.update(world);

    input.startPlacement('tower');
    hover(free);
    input.update(world);
    const before = selectBuild(world);
    click();
    step(world);

    const after = selectBuild(world);
    expect(selectEvents(world).some((event) => event.type === 'enemyKilled' && event.bounty > 0)).toBe(true);
    expect(after.gold).toBeLessThan(before.gold);
    expect(Math.floor(after.gold / after.towerCost)).toBe(Math.floor(before.gold / before.towerCost));
    expect(input.update(world).ghost).toBeNull();
    expect(input.placing).toBeNull();
  }, LONG_TEST_TIMEOUT_MS);

  it('sends nothing for a click on an invalid tile or off the map', () => {
    input.startPlacement('tower');
    sent = [];
    hover(path);
    click();
    hover(null);
    click();
    expect(sent).toEqual([]);
    expect(input.placing).toBe('tower');
  });

  it('never selects while placing', () => {
    input.startPlacement('tower');
    sent = [];
    hover(path, TOWER);
    click();
    expect(sent).toEqual([]);
  });

  it.each([
    ['Escape', (): void => press('Escape')],
    ['right-click', (): void => void rightClick()],
  ])('leaves placement mode on %s and sends nothing', (_, cancel) => {
    input.startPlacement('tower');
    hover(free);
    input.update(world);
    sent = [];

    cancel();

    expect(input.placing).toBeNull();
    expect(sent).toEqual([]);
    expect(input.update(world).ghost).toBeNull();
  });

  it.each([
    ['Escape', (): void => press('Escape')],
    ['right-click', (): void => void rightClick()],
  ])('on %s between the click and the step, leaves placement mode but the queued tower still goes pending', (_, cancel) => {
    pause();
    input.startPlacement('tower');
    hover(free);
    input.update(world);
    click();
    sent = [];

    cancel();
    expect(input.placing).toBeNull();
    expect(sent).toEqual([]);

    step(world);
    expect(input.update(world).ghost).toBeNull();
    const pending = selectBuild(world).pending ?? fail('expected a pending tower');
    expect(pending.tile).toEqual(free);

    press('Escape');
    expect(sent).toEqual([{ type: 'cancelTower', entity: pending.entity }]);
  });

  it('still suppresses the context menu when right-click cancels', () => {
    input.startPlacement('tower');
    expect(rightClick().defaultPrevented).toBe(true);
  });

  it('cancels a pending tower on Escape before it deselects', () => {
    placePending();
    const pending = selectBuild(world).pending ?? fail('expected a pending tower');

    press('Escape');
    expect(sent).toEqual([{ type: 'cancelTower', entity: pending.entity }]);

    step(world);
    input.update(world);
    expect(selectBuild(world).pending).toBeNull();
    press('Escape');
    expect(sent).toEqual([
      { type: 'cancelTower', entity: pending.entity },
      { type: 'select', entity: null },
    ]);
  });

  it('places the tower type it was started with: ghost, validity and command carry it, and Escape leaves as for basic', () => {
    pause();
    input.startPlacement('tower', 'acid');
    expect(input.placing).toBe('tower');

    hover(path);
    expect(input.update(world).ghost).toEqual({ tile: path, valid: false, kind: 'tower', tower: 'acid' });
    hover(free);
    expect(input.update(world).ghost).toEqual({ tile: free, valid: true, kind: 'tower', tower: 'acid' });
    sent = [];
    click();
    expect(sent).toEqual([{ type: 'placeTower', x: free.x, y: free.y, tower: 'acid' }]);

    step(world);
    expect(input.update(world).ghost).toBeNull();
    expect(input.placing).toBeNull();
    expect(selectBuild(world).pending?.tile).toEqual(free);

    // A later basic placement builds basic again.
    input.startPlacement('tower', 'acid');
    press('Escape');
    expect(input.placing).toBeNull();
    input.startPlacement('tower');
    hover(path);
    expect(input.update(world).ghost?.tower).toBe('basic');
  });

  it('leaves placement mode before cancelling a pending tower on Escape', () => {
    placePending();
    input.startPlacement('tower');
    sent = [];

    press('Escape');
    expect(input.placing).toBeNull();
    expect(sent).toEqual([]);
  });

  describe('placing a gold mine', () => {
    let deposit: Point;

    beforeEach(() => {
      deposit = firstTile(world, 'mine');
    });

    it('validates the ghost by kind: a mine only on a free deposit, a tower never on one', () => {
      input.startPlacement('mine');
      hover(deposit);
      expect(input.update(world)).toEqual({ hovered: null, ghost: { tile: deposit, valid: true, kind: 'mine' } });
      expect(canvas.style.cursor).toBe('crosshair');

      hover(free);
      expect(input.update(world)).toEqual({ hovered: null, ghost: { tile: free, valid: false, kind: 'mine' } });
      expect(canvas.style.cursor).toBe('not-allowed');

      input.startPlacement('tower');
      hover(deposit);
      expect(input.update(world).ghost).toEqual({ tile: deposit, valid: false, kind: 'tower', tower: 'basic' });
    });

    it('sends nothing for a click on grass', () => {
      input.startPlacement('mine');
      sent = [];
      hover(free);
      click();
      expect(sent).toEqual([]);
      expect(input.placing).toBe('mine');
    });

    it('sends placeMine on a deposit, holds the ghost until the mine stands, then leaves placement mode', () => {
      input.startPlacement('mine');
      hover(deposit);
      input.update(world);
      sent = [];
      click();
      expect(sent).toEqual([{ type: 'placeMine', x: deposit.x, y: deposit.y }]);

      hover(free);
      expect(input.update(world).ghost).toEqual({ tile: deposit, valid: true, kind: 'mine' });
      hover(deposit);
      click();
      expect(sent).toHaveLength(1);

      step(world);
      expect(input.update(world).ghost).toBeNull();
      expect(input.placing).toBeNull();
      expect(selectPlacement(world, deposit, 'mine')).toEqual({ ok: false, reason: 'occupied' });
    });

    it('switches kind while placing', () => {
      input.startPlacement('tower');
      hover(deposit);
      input.update(world);

      input.startPlacement('mine');
      expect(input.placing).toBe('mine');
      expect(input.update(world).ghost).toEqual({ tile: deposit, valid: true, kind: 'mine' });
      sent = [];
      click();
      expect(sent).toEqual([{ type: 'placeMine', x: deposit.x, y: deposit.y }]);
    });

    it.each([
      ['Escape', (): void => press('Escape')],
      ['right-click', (): void => void rightClick()],
    ])('leaves placement mode on %s and sends nothing', (_, cancel) => {
      input.startPlacement('mine');
      hover(deposit);
      input.update(world);
      sent = [];

      cancel();

      expect(input.placing).toBeNull();
      expect(sent).toEqual([]);
      expect(input.update(world).ghost).toBeNull();
    });
  });

  it('resets placement mode on a new world', () => {
    input.startPlacement('tower');
    hover(free);
    input.update(world);

    const restarted = createWorld({ seed: 1 });
    setupGame(restarted);
    expect(input.update(restarted)).toEqual({ hovered: null, ghost: null });
    expect(input.placing).toBeNull();
    expect(canvas.style.cursor).toBe('');
  });
});

/**
 * `setupGame` plus a second tower, placed on tick 1, on the tower tile other than `free` in range of the most tiles of
 * the live lane. Under the waves' health ramp the starting tower alone stalls below twice the tower cost, so no bounty
 * would ever hide a spend. Found from the lane rather than fixed, so it survives a change to the map's layout.
 */
function setupWithSecondTower(world: World, free: Point): void {
  setupGame(world);
  const lane = selectMap(world).lanes[0] ?? fail('no live lane');
  const { range } = selectBuild(world, 'tower');
  const coverage = (tile: Point): number =>
    lane.tiles.filter((laneTile) => Math.hypot(laneTile.x - tile.x, laneTile.y - tile.y) <= range).length;
  const candidates = buildableTiles(world, 'tower').filter((tile) => tile.x !== free.x || tile.y !== free.y);
  const tile = candidates.reduce<Point | null>((best, next) => (best && coverage(best) >= coverage(next) ? best : next), null);
  if (!tile) return fail('no tile for a second tower');
  enqueueCommand(world, { type: 'placeTower', x: tile.x, y: tile.y });
}

/**
 * Steps before which placing on `tile` hides the spend: the next step pays a bounty that keeps `floor(gold / cost)`
 * unchanged after the tower's cost. Searched in a twin world without the tower; seed 1 is deterministic.
 */
function findHidingStep(tile: Point): number {
  const world = createWorld({ seed: 1 });
  setupWithSecondTower(world, tile);
  for (let steps = 0; steps < 60 * 60 * 60; steps += 1) {
    const { gold, towerCost } = selectBuild(world);
    step(world);
    const bounty = selectEvents(world).reduce((sum, event) => sum + (event.type === 'enemyKilled' ? event.bounty : 0), 0);
    const hides = gold >= towerCost && bounty > 0 && Math.floor((gold - towerCost + bounty) / towerCost) === Math.floor(gold / towerCost);
    if (hides && selectPlacement(world, tile).ok) return steps;
  }
  return fail('no step where a bounty hides the spend');
}

describe('camera input', () => {
  let canvas: HTMLElement;
  let sent: Command[];
  let input: InputController;
  let camera: CameraController;
  let home: CameraView;

  beforeEach(() => {
    document.body.replaceChildren();
    canvas = document.createElement('canvas');
    document.body.append(canvas);
    sent = [];
    const world = createWorld({ seed: 1 });
    setupGame(world);
    camera = cameraFor(world);
    home = camera.view();
    input = createInput(canvas, { send: (command) => sent.push(command), pick: () => NOTHING, camera });
    input.update(world);
  });

  afterEach(() => input.dispose());

  function key(
    type: 'keydown' | 'keyup',
    code: string,
    init: KeyboardEventInit = {},
    target: EventTarget = window,
  ): void {
    target.dispatchEvent(new KeyboardEvent(type, { code, key: code, bubbles: true, cancelable: true, ...init }));
  }

  function pointer(type: string, clientX: number, clientY: number, init: PointerEventInit = {}): PointerEvent {
    const event = new PointerEvent(type, { clientX, clientY, bubbles: true, cancelable: true, ...init });
    canvas.dispatchEvent(event);
    return event;
  }

  /** One frame's camera step; the fake `groundAt` reads the view the step leaves. */
  function frame(): CameraView {
    camera.update(0.1);
    return camera.view();
  }

  it.each([
    ['KeyW', 'y', -1],
    ['ArrowUp', 'y', -1],
    ['KeyS', 'y', 1],
    ['ArrowDown', 'y', 1],
    ['KeyA', 'x', -1],
    ['ArrowLeft', 'x', -1],
    ['KeyD', 'x', 1],
    ['ArrowRight', 'x', 1],
  ] as const)('pans while %s is held', (code, axis, sign) => {
    key('keydown', code);
    const moved = frame();
    expect(Math.sign(moved.center[axis] - home.center[axis])).toBe(sign);
    key('keyup', code);
    expect(frame()).toEqual(moved);
  });

  it('leaves pan keys alone in a text field, with a modifier, or once something else handled them', () => {
    const field = document.createElement('input');
    document.body.append(field);
    key('keydown', 'KeyW', {}, field);
    key('keydown', 'KeyA', { ctrlKey: true });
    const handled = new KeyboardEvent('keydown', { code: 'ArrowDown', bubbles: true, cancelable: true });
    handled.preventDefault();
    window.dispatchEvent(handled);
    expect(frame()).toEqual(home);
  });

  it('lets go of held keys when the window loses focus', () => {
    key('keydown', 'KeyD');
    window.dispatchEvent(new Event('blur'));
    expect(frame()).toEqual(home);
  });

  it('recentres on Home', () => {
    key('keydown', 'KeyD');
    frame();
    key('keyup', 'KeyD');
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', code: 'Home' }));
    expect(camera.view()).toEqual(home);
  });

  it('edge-scrolls with the pointer at a canvas edge until it leaves the page', () => {
    pointer('pointermove', 0, 300);
    const moved = frame();
    expect(moved.center.x).toBeLessThan(home.center.x);
    // Onto UI: still on the page, so it keeps scrolling.
    canvas.dispatchEvent(new PointerEvent('pointerleave'));
    expect(frame().center.x).toBeLessThan(moved.center.x);
    const left = camera.view();
    document.body.dispatchEvent(new PointerEvent('pointerout', { bubbles: true, relatedTarget: null }));
    expect(frame()).toEqual(left);
  });

  it('edge-scrolls at the top edge with the pointer over the top bar, which covers it', () => {
    const bar = document.createElement('div');
    document.body.append(bar);
    // The canvas sees the pointer go into the bar as a leave, then nothing.
    pointer('pointermove', 500, 50);
    canvas.dispatchEvent(new PointerEvent('pointerleave'));
    bar.dispatchEvent(new PointerEvent('pointermove', { clientX: 500, clientY: 4, bubbles: true }));
    const moved = frame();
    expect(moved.center.y).toBeLessThan(home.center.y);
    expect(moved.center.x).toBe(home.center.x);
  });

  it('does not hover what is under UI over the canvas', () => {
    let picked = 0;
    input.dispose();
    input = createInput(canvas, {
      send: (command) => sent.push(command),
      pick: () => {
        picked += 1;
        return { entity: TOWER, tile: null };
      },
      camera,
    });
    const world = createWorld({ seed: 2 });
    input.update(world);
    document.body.dispatchEvent(new PointerEvent('pointermove', { clientX: 500, clientY: 4, bubbles: true }));
    expect(input.update(world).hovered).toBeNull();
    expect(picked).toBe(0);
  });

  it('cancels with Escape even with a modifier or in a text field, unlike the pan keys', () => {
    const field = document.createElement('input');
    document.body.append(field);
    key('keydown', 'Escape', { key: 'Escape', ctrlKey: true });
    key('keydown', 'Escape', { key: 'Escape' }, field);
    expect(sent).toEqual([
      { type: 'select', entity: null },
      { type: 'select', entity: null },
    ]);
  });

  it('drags the map with the middle button, which never selects', () => {
    const down = pointer('pointerdown', 500, 300, { button: 1, buttons: 4 });
    expect(down.defaultPrevented).toBe(true);
    pointer('pointermove', 540, 300, { buttons: 4 });
    const dragged = frame();
    expect(dragged.center.x).toBeLessThan(home.center.x);
    pointer('pointerup', 540, 300, { button: 1 });
    canvas.dispatchEvent(new MouseEvent('click', { clientX: 540, clientY: 300, button: 1 }));
    pointer('pointermove', 600, 300);
    expect(frame()).toEqual(dragged);
    expect(sent).toEqual([]);
  });

  it('ends a drag whose middle button went up unseen', () => {
    pointer('pointerdown', 500, 300, { button: 1, buttons: 4 });
    pointer('pointermove', 500, 300, { buttons: 1 });
    pointer('pointermove', 560, 300, { buttons: 1 });
    expect(frame()).toEqual(home);
  });

  it('zooms with the wheel instead of scrolling the page', () => {
    const wheel = new WheelEvent('wheel', { deltaY: -100, clientX: 500, clientY: 300, cancelable: true });
    canvas.dispatchEvent(wheel);
    expect(wheel.defaultPrevented).toBe(true);
    expect(frame().zoom).toBeGreaterThan(1);
    canvas.dispatchEvent(new WheelEvent('wheel', { deltaY: 3, deltaMode: 1, clientX: 500, clientY: 300 }));
    expect(frame().zoom).toBeCloseTo(2 ** (100 / 500 - 120 / 500), 9);
  });
});

/**
 * A real camera controller over a 1000 × 600 canvas at the origin, with a fake `groundAt`: 40 px a tile, screen axes
 * on ground axes, read from the current view (what render would have drawn after the last update).
 */
function cameraFor(world: World): CameraController {
  const camera: CameraController = createCameraController({
    world: () => world,
    groundAt: (clientX, clientY) => {
      const { center, zoom } = camera.view();
      return { x: center.x + (clientX - 500) / (40 * zoom), y: center.y + (clientY - 300) / (40 * zoom) };
    },
    viewport: () => ({ left: 0, top: 0, width: 1000, height: 600 }),
    home: { center: { x: 30, y: 30 }, zoom: 1 },
  });
  return camera;
}

/** First tile in the start region's core where `kind` may be built: grass for a tower, a free deposit for a mine. */
function firstTile(world: World, kind: BuildKind): Point {
  return buildableTiles(world, kind)[0] ?? fail(`no tile for a ${kind}`);
}

/** Tiles in the start region's core where `kind` may be built, in row-major order. */
function buildableTiles(world: World, kind: BuildKind): Point[] {
  const { regions, start } = selectMap(world);
  const core = regions[start]?.core ?? fail('no start region');
  const tiles: Point[] = [];
  for (let y = core.y; y < core.y + core.size; y += 1) {
    for (let x = core.x; x < core.x + core.size; x += 1) {
      if (selectPlacement(world, { x, y }, kind).ok) tiles.push({ x, y });
    }
  }
  return tiles;
}

function fail(message: string): never {
  throw new Error(message);
}

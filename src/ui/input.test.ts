// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createWorld, type Command, type Entity, type World } from '../sim/index.ts';
import { createInput, type InputController, type PickResult } from './input.ts';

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
    input = createInput(canvas, {
      send: (command) => sent.push(command),
      pick: (clientX, clientY) => {
        picks.push({ clientX, clientY });
        return under;
      },
    });
    world = createWorld({ seed: 1 });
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

  it('deselects on Escape and ignores other keys', () => {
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

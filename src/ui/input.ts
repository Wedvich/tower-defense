import type { Command, Entity, Point, WorldReader } from '../sim/index.ts';

/** What is under a client-pixel position. `main.ts` passes render's `Pick`, which has this shape. */
export interface PickResult {
  readonly entity: Entity | null;
  readonly tile: Point | null;
}

export interface InputOptions {
  readonly send: (command: Command) => void;
  /** Read-only query; answers from the objects drawn last frame. */
  readonly pick: (clientX: number, clientY: number) => PickResult;
}

/** UI view state render draws on top of the world. `main.ts` passes it to render as `Overlay`. */
export interface InputView {
  readonly hovered: Entity | null;
  readonly ghost: { readonly tile: Point; readonly valid: boolean } | null;
}

export interface InputController {
  /** Once per frame, after stepping: re-picks at the last pointer position and resets everything when `world` is a new world (restart). */
  update(world: WorldReader): InputView;
  dispose(): void;
}

const IDLE: InputView = { hovered: null, ghost: null };

/** Owns the pointer on the game canvas: hover, click to select or deselect, Escape, cursor. Hover never enters the sim. */
export function createInput(canvas: HTMLElement, { send, pick }: InputOptions): InputController {
  const listeners = new AbortController();
  const { signal } = listeners;
  let pointer: { readonly clientX: number; readonly clientY: number } | null = null;
  let world: WorldReader | null = null;
  let view = IDLE;

  canvas.addEventListener(
    'pointermove',
    // Only records: picking once per frame in `update` keeps hover right under a still cursor too.
    (event) => {
      pointer = { clientX: event.clientX, clientY: event.clientY };
    },
    { signal },
  );
  canvas.addEventListener('pointerleave', () => (pointer = null), { signal });
  canvas.addEventListener(
    'click',
    (event) => {
      if (event.button !== 0) return;
      // Pick at the click's own position: the last `update` may be a frame behind it.
      send({ type: 'select', entity: pick(event.clientX, event.clientY).entity });
    },
    { signal },
  );
  canvas.addEventListener('contextmenu', (event) => event.preventDefault(), { signal });
  window.addEventListener(
    'keydown',
    (event) => {
      if (event.key !== 'Escape') return;
      send({ type: 'select', entity: null });
    },
    { signal },
  );

  function show(next: InputView): InputView {
    if (next.hovered !== view.hovered) canvas.style.cursor = next.hovered === null ? '' : 'pointer';
    view = next;
    return view;
  }

  return {
    update(next) {
      if (next !== world) {
        world = next;
        // `pick` answers from what render drew last frame, which was the old world: its ids mean nothing here.
        return show(IDLE);
      }
      if (pointer === null) return show(IDLE);
      const hovered = pick(pointer.clientX, pointer.clientY).entity;
      return hovered === view.hovered ? view : show({ hovered, ghost: null });
    },
    dispose() {
      listeners.abort();
      canvas.style.cursor = '';
    },
  };
}

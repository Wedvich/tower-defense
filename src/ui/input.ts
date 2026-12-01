import { selectBuild, selectPlacement, type Command, type Entity, type Point, type WorldReader } from '../sim/index.ts';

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
  /** Enters placement mode: deselects, drops hover, and shows a ghost tile under the cursor until a place or a cancel. */
  startPlacement(): void;
  readonly placing: boolean;
  dispose(): void;
}

const IDLE: InputView = { hovered: null, ghost: null };

/**
 * Owns the pointer on the game canvas: hover, click to select or deselect, placement mode, Escape, cursor.
 * Hover and the ghost never enter the sim.
 */
export function createInput(canvas: HTMLElement, { send, pick }: InputOptions): InputController {
  const listeners = new AbortController();
  const { signal } = listeners;
  let pointer: { readonly clientX: number; readonly clientY: number } | null = null;
  let world: WorldReader | null = null;
  let view = IDLE;
  let placing = false;
  /** Tile of a sent `placeTower` the sim hasn't applied yet. */
  let placed: Point | null = null;

  function stopPlacement(): void {
    placing = false;
    placed = null;
  }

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
      const { entity, tile } = pick(event.clientX, event.clientY);
      if (!placing) {
        send({ type: 'select', entity });
        return;
      }
      // One tower per placement: a second click before the first applies would only be rejected by the sim.
      if (placed !== null || tile === null || world === null) return;
      if (!selectPlacement(world, tile).ok) return;
      send({ type: 'placeTower', x: tile.x, y: tile.y });
      placed = tile;
    },
    { signal },
  );
  canvas.addEventListener(
    'contextmenu',
    (event) => {
      event.preventDefault();
      stopPlacement();
    },
    { signal },
  );
  window.addEventListener(
    'keydown',
    (event) => {
      if (event.key !== 'Escape') return;
      if (placing) {
        stopPlacement();
        return;
      }
      const pending = world === null ? null : selectBuild(world).pending;
      send(pending === null ? { type: 'select', entity: null } : { type: 'cancelTower', entity: pending.entity });
    },
    { signal },
  );

  function show(next: InputView): InputView {
    const cursor = cursorFor(next);
    if (canvas.style.cursor !== cursor) canvas.style.cursor = cursor;
    view = next;
    return view;
  }

  /** Keeps the previous object when nothing changed, so an unchanged frame allocates nothing. */
  function showGhost(ghost: InputView['ghost']): InputView {
    const current = view.ghost;
    const same =
      ghost === current ||
      (ghost !== null &&
        current !== null &&
        ghost.valid === current.valid &&
        ghost.tile.x === current.tile.x &&
        ghost.tile.y === current.tile.y);
    return same && view.hovered === null ? view : show({ hovered: null, ghost });
  }

  function updatePlacement(current: WorldReader): InputView {
    if (placed !== null) {
      // Holding the ghost until the sim spends the tower avoids a blink on frames that run no step.
      // The placed tile turning occupied is our tower spawning. Not gold: a bounty in the same step can hide the spend.
      const check = selectPlacement(current, placed);
      if (!check.ok && check.reason === 'occupied') {
        stopPlacement();
        return updateHover();
      }
      if (check.ok) return showGhost({ tile: placed, valid: true });
      // The tile went bad before the command applied, so the sim will reject it: let the player pick again.
      placed = null;
    }
    const tile = pointer === null ? null : pick(pointer.clientX, pointer.clientY).tile;
    return showGhost(tile === null ? null : { tile, valid: selectPlacement(current, tile).ok });
  }

  function updateHover(): InputView {
    if (pointer === null) return show(IDLE);
    const hovered = pick(pointer.clientX, pointer.clientY).entity;
    return hovered === view.hovered && view.ghost === null ? view : show({ hovered, ghost: null });
  }

  return {
    update(next) {
      if (next !== world) {
        world = next;
        stopPlacement();
        // `pick` answers from what render drew last frame, which was the old world: its ids mean nothing here.
        return show(IDLE);
      }
      return placing ? updatePlacement(next) : updateHover();
    },
    startPlacement() {
      // Deselecting first keeps the selected tower's range circle and the ghost's from showing together.
      send({ type: 'select', entity: null });
      placing = true;
      placed = null;
      show(IDLE);
    },
    get placing() {
      return placing;
    },
    dispose() {
      listeners.abort();
      canvas.style.cursor = '';
    },
  };
}

function cursorFor({ hovered, ghost }: InputView): string {
  if (ghost !== null) return ghost.valid ? 'crosshair' : 'not-allowed';
  return hovered === null ? '' : 'pointer';
}

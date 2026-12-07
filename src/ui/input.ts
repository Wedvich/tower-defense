import {
  selectBuild,
  selectPlacement,
  selectRegions,
  type BuildKind,
  type Command,
  type Entity,
  type Point,
  type TowerTypeName,
  type WorldReader,
} from '../sim/index.ts';
import type { CameraInput, PanKey } from './camera.ts';
import { lockedRegionAt } from './region-panel.ts';
import { isTextEntry } from './text-entry.ts';

/** What is under a client-pixel position. `main.ts` passes render's `Pick`, which has this shape. */
export interface PickResult {
  readonly entity: Entity | null;
  readonly tile: Point | null;
}

export interface InputOptions {
  readonly send: (command: Command) => void;
  /** Read-only query; answers from the objects drawn last frame. */
  readonly pick: (clientX: number, clientY: number) => PickResult;
  /** Gets every pan and zoom input; none of it reaches hover, click or placement. */
  readonly camera: CameraInput;
  /**
   * Opens the region panel on the locked region under a click (its index into `selectRegions`), or closes it with null
   * on any other click, on Escape and when placement starts. Optional for hosts with no region panel (the bench page).
   */
  readonly showRegion?: (region: number | null) => void;
}

/** UI view state render draws on top of the world. `main.ts` passes it to render as `Overlay`. */
export interface InputView {
  readonly hovered: Entity | null;
  /** `kind` is what is being placed, and for a tower `tower` its type, so the overlay can draw that build view. */
  readonly ghost: {
    readonly tile: Point;
    readonly valid: boolean;
    readonly kind: BuildKind;
    readonly tower?: TowerTypeName;
  } | null;
}

export interface InputController {
  /** Once per frame, after stepping: re-picks at the last pointer position and resets everything when `world` is a new world (restart). */
  update(world: WorldReader): InputView;
  /**
   * Enters placement mode for `kind`: deselects, drops hover, and shows a ghost tile under the cursor until a place or a
   * cancel. While already placing, switches to `kind`. `tower` is the tower type, default basic; a mine ignores it.
   */
  startPlacement(kind: BuildKind, tower?: TowerTypeName): void;
  /** The kind being placed, or null when not placing. */
  readonly placing: BuildKind | null;
  dispose(): void;
}

const IDLE: InputView = { hovered: null, ghost: null };

/**
 * Owns the pointer on the game canvas: hover, click to select or deselect, placement mode, Escape, cursor.
 * Hover and the ghost never enter the sim. Routes pan keys, edge scroll, middle-button drags and the wheel to
 * `camera`.
 */
export function createInput(canvas: HTMLElement, { send, pick, camera, showRegion = noRegionPanel }: InputOptions): InputController {
  const listeners = new AbortController();
  const { signal } = listeners;
  let pointer: { readonly clientX: number; readonly clientY: number } | null = null;
  let world: WorldReader | null = null;
  let view = IDLE;
  let placing: BuildKind | null = null;
  /** Meaningful only while `placing` is a tower. */
  let placingTower: TowerTypeName = 'basic';
  /** Tile of a sent `placeTower` or `placeMine` the sim hasn't applied yet. */
  let placed: Point | null = null;
  let dragging = false;

  function stopPlacement(): void {
    placing = null;
    placed = null;
  }

  canvas.addEventListener(
    'pointermove',
    // Only records: picking once per frame in `update` keeps hover right under a still cursor too.
    (event) => {
      pointer = { clientX: event.clientX, clientY: event.clientY };
      if (!dragging) return;
      // The middle button can go up without a pointerup while another button is still down.
      if ((event.buttons & MIDDLE_BUTTONS_BIT) === 0) endDrag();
      else camera.dragMove(pointer);
    },
    { signal },
  );
  canvas.addEventListener(
    'pointerleave',
    () => {
      pointer = null;
    },
    { signal },
  );
  // Edge scroll listens on the window: the full-width top bar covers the canvas's top edge, so canvas events never
  // reach it there. Hover and clicks stay on the canvas, so nothing under the bar hovers.
  window.addEventListener(
    'pointermove',
    (event) => camera.pointer({ clientX: event.clientX, clientY: event.clientY }),
    { signal },
  );
  // A null `relatedTarget` means the pointer left the page; stop scrolling instead of panning while it is elsewhere.
  window.addEventListener(
    'pointerout',
    (event) => {
      if (event.relatedTarget === null) camera.pointer(null);
    },
    { signal },
  );
  canvas.addEventListener(
    'pointerdown',
    (event) => {
      if (event.button !== MIDDLE_BUTTON) return;
      // Stops the browser's middle-click autoscroll.
      event.preventDefault();
      // Keeps the drag's moves and its release coming while the cursor is off the canvas.
      canvas.setPointerCapture(event.pointerId);
      dragging = true;
      camera.dragStart({ clientX: event.clientX, clientY: event.clientY });
    },
    { signal },
  );
  canvas.addEventListener(
    'pointerup',
    (event) => {
      if (event.button === MIDDLE_BUTTON) endDrag();
    },
    { signal },
  );
  canvas.addEventListener('pointercancel', endDrag, { signal });
  canvas.addEventListener('lostpointercapture', endDrag, { signal });
  canvas.addEventListener(
    'wheel',
    (event) => {
      event.preventDefault();
      const pixels = event.deltaY * (WHEEL_MODE_PIXELS[event.deltaMode] ?? 1);
      camera.wheel(pixels, { clientX: event.clientX, clientY: event.clientY });
    },
    { signal, passive: false },
  );
  canvas.addEventListener(
    'click',
    (event) => {
      if (event.button !== 0) return;
      // Pick at the click's own position: the last `update` may be a frame behind it.
      const { entity, tile } = pick(event.clientX, event.clientY);
      if (placing === null) {
        send({ type: 'select', entity });
        // `pick` returns no entity in the fog, so a click there is a tile in a locked region.
        if (entity !== null || tile === null || world === null) showRegion(null);
        else showRegion(lockedRegionAt(selectRegions(world), tile));
        return;
      }
      // One building per placement: a second click before the first applies would only be rejected by the sim.
      if (placed !== null || tile === null || world === null) return;
      if (!selectPlacement(world, tile, placing, placingTower).ok) return;
      send(PLACE_COMMAND[placing](tile, placingTower));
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
      if (event.key === 'Escape') {
        escape();
        return;
      }
      if (event.ctrlKey || event.metaKey || event.altKey || isTextEntry(event.target)) return;
      // Already handled, like the build menu's arrow keys moving between its items.
      if (event.defaultPrevented) return;
      const pan = PAN_KEYS[event.code];
      if (pan !== undefined) {
        event.preventDefault();
        camera.key(pan, true);
        return;
      }
      if (event.key !== 'Home') return;
      event.preventDefault();
      camera.home();
    },
    { signal },
  );

  function escape(): void {
    if (placing !== null) {
      stopPlacement();
      return;
    }
    showRegion(null);
    const pending = world === null ? null : selectBuild(world).pending;
    send(pending === null ? { type: 'select', entity: null } : { type: 'cancelTower', entity: pending.entity });
  }

  // Releases even inside a text field or with a modifier: a key held as focus moved must not stay stuck.
  window.addEventListener(
    'keyup',
    (event) => {
      const pan = PAN_KEYS[event.code];
      if (pan !== undefined) camera.key(pan, false);
    },
    { signal },
  );
  // Keyups never arrive once the window loses focus.
  window.addEventListener('blur', () => camera.releaseKeys(), { signal });

  function endDrag(): void {
    if (!dragging) return;
    dragging = false;
    camera.dragEnd();
  }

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
        ghost.kind === current.kind &&
        ghost.tower === current.tower &&
        ghost.tile.x === current.tile.x &&
        ghost.tile.y === current.tile.y);
    return same && view.hovered === null ? view : show({ hovered: null, ghost });
  }

  function updatePlacement(current: WorldReader, kind: BuildKind): InputView {
    if (placed !== null) {
      // Holding the ghost until the sim spends the build avoids a blink on frames that run no step.
      // The placed tile turning occupied is our building spawning. Not gold: a bounty in the same step can hide the spend.
      const check = selectPlacement(current, placed, kind, placingTower);
      if (!check.ok && check.reason === 'occupied') {
        stopPlacement();
        return updateHover();
      }
      if (check.ok) return showGhost(ghostOf(placed, true, kind));
      // The tile went bad before the command applied, so the sim will reject it: let the player pick again.
      placed = null;
    }
    const tile = pointer === null ? null : pick(pointer.clientX, pointer.clientY).tile;
    return showGhost(tile === null ? null : ghostOf(tile, selectPlacement(current, tile, kind, placingTower).ok, kind));
  }

  function ghostOf(tile: Point, valid: boolean, kind: BuildKind): NonNullable<InputView['ghost']> {
    return kind === 'tower' ? { tile, valid, kind, tower: placingTower } : { tile, valid, kind };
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
      return placing === null ? updateHover() : updatePlacement(next, placing);
    },
    startPlacement(kind, tower = 'basic') {
      // Deselecting first keeps the selected tower's range circle and the ghost's from showing together.
      send({ type: 'select', entity: null });
      showRegion(null);
      placing = kind;
      placingTower = tower;
      placed = null;
      show(IDLE);
    },
    get placing() {
      return placing;
    },
    dispose() {
      listeners.abort();
      endDrag();
      camera.releaseKeys();
      canvas.style.cursor = '';
    },
  };
}

function noRegionPanel(): void {}

const MIDDLE_BUTTON = 1;
/** `MouseEvent.buttons` bit for the middle button. */
const MIDDLE_BUTTONS_BIT = 4;

/** By `KeyboardEvent.code`, so WASD sits in the same place on every layout. */
const PAN_KEYS: Partial<Record<string, PanKey>> = {
  KeyW: 'up',
  KeyA: 'left',
  KeyS: 'down',
  KeyD: 'right',
  ArrowUp: 'up',
  ArrowLeft: 'left',
  ArrowDown: 'down',
  ArrowRight: 'right',
};

/** Wheel delta to pixels, by `WheelEvent.deltaMode`: pixels, lines, pages. */
const WHEEL_MODE_PIXELS: Partial<Record<number, number>> = { 0: 1, 1: 40, 2: 800 };

const PLACE_COMMAND = {
  tower: ({ x, y }, tower) => ({ type: 'placeTower', x, y, tower }),
  mine: ({ x, y }) => ({ type: 'placeMine', x, y }),
} as const satisfies Record<BuildKind, (tile: Point, tower: TowerTypeName) => Command>;

function cursorFor({ hovered, ghost }: InputView): string {
  if (ghost !== null) return ghost.valid ? 'crosshair' : 'not-allowed';
  return hovered === null ? '' : 'pointer';
}

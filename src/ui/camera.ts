/**
 * The camera controller: the only writer of the view (docs/ARCHITECTURE.md, "Camera"). It adds no listeners;
 * `input.ts` feeds it keys, edge scroll, middle-button drags and the wheel. It does no projection math: every
 * screen-to-ground question goes to `groundAt`, which answers with the camera of the last drawn frame.
 */
import { selectMap, type Point, type WorldReader } from '../sim/index.ts';

export interface CameraView {
  /** Ground point at the centre of the screen, in sim tiles. */
  readonly center: Point;
  /** Relative to the default zoom, 1. */
  readonly zoom: number;
}

export const ZOOM_MIN = 0.5;
export const ZOOM_MAX = 2;
/** Keys and edge scroll pan one canvas width in this many seconds. */
export const PAN_SECONDS_PER_SCREEN = 1.5;
/** The pointer within this many pixels of a canvas edge pans the view. */
export const EDGE_SCROLL_PX = 12;
/** Wheel pixels per doubling of the zoom: a 100 px mouse notch zooms by about 1.15×. */
const WHEEL_PX_PER_DOUBLING = 500;

export type PanKey = 'up' | 'down' | 'left' | 'right';

export interface CanvasRect {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

export interface CameraOptions {
  /** The world whose map bounds the view and whose start region `home` returns to. */
  readonly world: () => WorldReader;
  /** Render's `groundAt`: unbounded ground point under a client pixel, as last drawn; null before the first frame. */
  readonly groundAt: (clientX: number, clientY: number) => Point | null;
  /** The canvas's client rect. */
  readonly viewport: () => CanvasRect;
  /** The view to start at, and the one `home` returns to. */
  readonly home: CameraView;
}

/** What `input.ts` tells the camera. Positions are client pixels. */
export interface CameraInput {
  /** Holds or releases a pan key. */
  key(key: PanKey, held: boolean): void;
  /** Releases every pan key, for when the window loses focus and keyups never arrive. */
  releaseKeys(): void;
  /** Where the pointer is on the page, for edge scroll; null once it leaves the page. */
  pointer(point: ClientPoint | null): void;
  /** Anchors a middle-button drag at the ground under `point`. */
  dragStart(point: ClientPoint): void;
  dragMove(point: ClientPoint): void;
  dragEnd(): void;
  /** A wheel turn of `deltaY` pixels at `point`; negative zooms in. */
  wheel(deltaY: number, point: ClientPoint): void;
  /** Back to the start region at zoom 1. */
  home(): void;
}

export interface ClientPoint {
  readonly clientX: number;
  readonly clientY: number;
}

/** Structurally `CameraHolder` (`src/cameraHolder.ts`), which `main.ts` checks, plus what input feeds it. */
export interface CameraController extends CameraInput {
  view(): CameraView;
  /** Centres the view on `point`, at `zoom` if given; otherwise keeps the zoom. Both are clamped. */
  lookAt(point: Point, zoom?: number): void;
  /** Applies this frame's input; real time, so it pans while the game is paused. */
  update(realSeconds: number): void;
}

const PAN_DIRECTION = {
  up: { x: 0, y: -1 },
  down: { x: 0, y: 1 },
  left: { x: -1, y: 0 },
  right: { x: 1, y: 0 },
} as const satisfies Record<PanKey, Point>;

export function createCameraController({ world, groundAt, viewport, home }: CameraOptions): CameraController {
  let current = clampView(home);
  const held = new Set<PanKey>();
  let pointer: ClientPoint | null = null;
  let drag: { readonly anchor: Point; point: ClientPoint } | null = null;
  /** Wheel turns since the last update: zoom factor and the latest cursor. */
  let wheel: { factor: number; point: ClientPoint } | null = null;

  function clampView({ center, zoom }: CameraView): CameraView {
    const { width, height } = selectMap(world());
    return {
      center: { x: clamp(center.x, 0, width), y: clamp(center.y, 0, height) },
      zoom: clamp(zoom, ZOOM_MIN, ZOOM_MAX),
    };
  }

  /** Screen direction from keys and edge scroll, unit length or zero. */
  function panDirection(rect: CanvasRect): Point {
    let x = 0;
    let y = 0;
    for (const key of held) {
      x += PAN_DIRECTION[key].x;
      y += PAN_DIRECTION[key].y;
    }
    if (pointer !== null && drag === null) {
      const edge = edgeDirection(rect, pointer);
      x += edge.x;
      y += edge.y;
    }
    x = Math.sign(x);
    y = Math.sign(y);
    const length = Math.hypot(x, y);
    return length === 0 ? { x: 0, y: 0 } : { x: x / length, y: y / length };
  }

  /** Ground moved by sliding the screen `dx`, `dy` pixels, measured at the canvas centre. */
  function groundShift(rect: CanvasRect, dx: number, dy: number): Point | null {
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const from = groundAt(cx, cy);
    const to = groundAt(cx + dx, cy + dy);
    if (from === null || to === null) return null;
    return { x: to.x - from.x, y: to.y - from.y };
  }

  return {
    view: () => current,
    lookAt(point, zoom = current.zoom) {
      current = clampView({ center: { x: point.x, y: point.y }, zoom });
    },
    update(realSeconds) {
      if (held.size === 0 && pointer === null && drag === null && wheel === null) return;
      const rect = viewport();
      // Every `groundAt` below sees the camera as last drawn, so shifts add up before the view changes.
      let shift: Point = { x: 0, y: 0 };
      const direction = panDirection(rect);
      if ((direction.x !== 0 || direction.y !== 0) && realSeconds > 0) {
        const pixels = (rect.width / PAN_SECONDS_PER_SCREEN) * realSeconds;
        shift = add(shift, groundShift(rect, direction.x * pixels, direction.y * pixels));
      }
      if (drag !== null) {
        const under = groundAt(drag.point.clientX, drag.point.clientY);
        // Moves the anchor back under the cursor.
        if (under !== null) shift = add(shift, { x: drag.anchor.x - under.x, y: drag.anchor.y - under.y });
      }
      let { zoom } = current;
      let center = add(current.center, shift);
      if (wheel !== null) {
        const nextZoom = clamp(zoom * wheel.factor, ZOOM_MIN, ZOOM_MAX);
        const under = groundAt(wheel.point.clientX, wheel.point.clientY);
        if (under !== null && nextZoom !== zoom) {
          // The ground under the cursor after this frame's shift stays under it: center' = g + (center − g) / k.
          const g = add(under, shift);
          const k = nextZoom / zoom;
          center = { x: g.x + (center.x - g.x) / k, y: g.y + (center.y - g.y) / k };
          zoom = nextZoom;
        }
        wheel = null;
      }
      if (center.x === current.center.x && center.y === current.center.y && zoom === current.zoom) return;
      current = clampView({ center, zoom });
    },
    key(key, isHeld) {
      if (isHeld) held.add(key);
      else held.delete(key);
    },
    releaseKeys() {
      held.clear();
    },
    pointer(point) {
      pointer = point;
    },
    dragStart(point) {
      const anchor = groundAt(point.clientX, point.clientY);
      drag = anchor === null ? null : { anchor, point };
    },
    dragMove(point) {
      if (drag !== null) drag.point = point;
    },
    dragEnd() {
      drag = null;
    },
    wheel(deltaY, point) {
      const factor = 2 ** (-deltaY / WHEEL_PX_PER_DOUBLING);
      wheel = { factor: (wheel?.factor ?? 1) * factor, point };
    },
    home() {
      current = clampView(home);
    },
  };
}

/** -1, 0 or 1 per axis: which canvas edges the pointer is within `EDGE_SCROLL_PX` of. */
function edgeDirection(rect: CanvasRect, { clientX, clientY }: ClientPoint): Point {
  const x = clientX - rect.left;
  const y = clientY - rect.top;
  return {
    x: x < EDGE_SCROLL_PX ? -1 : x >= rect.width - EDGE_SCROLL_PX ? 1 : 0,
    y: y < EDGE_SCROLL_PX ? -1 : y >= rect.height - EDGE_SCROLL_PX ? 1 : 0,
  };
}

function add(a: Point, b: Point | null): Point {
  return b === null ? a : { x: a.x + b.x, y: a.y + b.y };
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

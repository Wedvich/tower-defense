/**
 * The camera view as `main.ts` and the debug hook see it (docs/ARCHITECTURE.md, "Camera"). The UI's camera controller
 * implements `CameraHolder` with its own `CameraView` (UI and render never import each other or this file's
 * neighbours), and `main.ts` checks the two match. Owner: gameplay dev.
 */
import { selectMap, type Point, type WorldReader } from './sim/index.ts';

export interface CameraView {
  /** Ground point at the centre of the screen, in sim tiles. */
  readonly center: Point;
  /** Relative to the default zoom, 1. */
  readonly zoom: number;
}

export interface CameraHolder {
  /** The view to draw this frame. */
  view(): CameraView;
  /** Centres the view on `point`, at `zoom` if given; otherwise keeps the zoom. */
  lookAt(point: Point, zoom?: number): void;
  /** Moves the camera once per frame, on real time: it pans while the game is paused. */
  update(realSeconds: number): void;
}

/** The view a game starts at: the start region's centre, at the default zoom. */
export function defaultView(world: WorldReader): CameraView {
  const { regions, start } = selectMap(world);
  const region = regions[start];
  if (region === undefined) throw new Error('the map has no start region');
  return { center: { x: region.x + region.size / 2, y: region.y + region.size / 2 }, zoom: 1 };
}

/** A camera that only moves when told to, until the UI's controller (#333) replaces it. */
export function createFixedCamera(start: CameraView): CameraHolder {
  let current = start;
  return {
    view: () => current,
    lookAt(point, zoom = current.zoom) {
      current = { center: { x: point.x, y: point.y }, zoom };
    },
    update() {},
  };
}

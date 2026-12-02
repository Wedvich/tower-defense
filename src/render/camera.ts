import { Euler, MathUtils, Matrix4, OrthographicCamera, Vector3 } from 'three';
import type { Point } from '../sim/index.ts';
import { toScene } from './coords.ts';

/** Rotation around the vertical axis: looking along the map diagonal. */
export const CAMERA_YAW = MathUtils.degToRad(45);
/** Tilt below the horizon. ~35.26° is true isometric. */
export const CAMERA_PITCH = MathUtils.degToRad(35.264);
/** Distance from the look-at point; only needs to clear the scene for an orthographic camera. */
const CAMERA_DISTANCE = 50;
/** Empty space around the default fit, as a fraction of its on-screen size. */
export const CAMERA_MARGIN = 0.08;
/**
 * The camera's fixed orientation: yaw, then tilt down, no roll. Billboards (health bars) copy it so they face the
 * camera without reading it each frame. Never mutate it.
 */
export const CAMERA_ROTATION = new Euler(-CAMERA_PITCH, CAMERA_YAW, 0, 'YXZ');

/** Where the camera looks and how far it's zoomed: render's side of the UI's `CameraView` (see ARCHITECTURE.md, "Camera"). */
export interface View {
  /** Ground point at the centre of the screen, in sim tiles. */
  readonly center: Point;
  /** Relative to the default fit: 2 shows half as much ground across. */
  readonly zoom: number;
}

export interface IsoCamera {
  readonly camera: OrthographicCamera;
  /** Sets the side, in tiles, of the square area the default zoom fits on screen: the start region's core. */
  fit(size: number): void;
  /** Centres on `view.center` and sizes the frustum to the default fit divided by `view.zoom`, for a viewport in pixels. */
  apply(view: View, width: number, height: number): void;
}

/** Offset from the look-at point to the camera, in scene units. */
const OFFSET = new Vector3(
  Math.cos(CAMERA_PITCH) * Math.sin(CAMERA_YAW),
  Math.sin(CAMERA_PITCH),
  Math.cos(CAMERA_PITCH) * Math.cos(CAMERA_YAW),
).multiplyScalar(CAMERA_DISTANCE);

/** Ground to view space, ignoring position: the camera's rotation inverted. */
const TO_VIEW = new Matrix4().makeRotationFromEuler(CAMERA_ROTATION).invert();
const corner = new Vector3();

/**
 * Half the frustum's height, in scene units, at zoom 1: fits a `size` × `size` ground square, with `CAMERA_MARGIN`
 * around it, into a viewport of `aspect` (width / height). A portrait viewport still fits the square's width.
 */
export function defaultHalfHeight(aspect: number, size: number): number {
  let halfWidth = 0;
  let halfHeight = 0;
  for (const [x, y] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) {
    toScene((x * size) / 2, (y * size) / 2, 0, corner).applyMatrix4(TO_VIEW);
    halfWidth = Math.max(halfWidth, Math.abs(corner.x));
    halfHeight = Math.max(halfHeight, Math.abs(corner.y));
  }
  return Math.max(halfHeight, halfWidth / aspect) * (1 + CAMERA_MARGIN);
}

/** An orthographic isometric camera. It shows nothing useful until `apply` places it. */
export function createIsoCamera(): IsoCamera {
  const camera = new OrthographicCamera(-1, 1, 1, -1, 0.1, CAMERA_DISTANCE * 2);
  camera.rotation.copy(CAMERA_ROTATION);
  let size = 1;

  return {
    camera,
    fit(next) {
      size = next;
    },
    apply({ center, zoom }, width, height) {
      const aspect = width / Math.max(height, 1);
      const half = defaultHalfHeight(aspect, size) / zoom;
      camera.left = -half * aspect;
      camera.right = half * aspect;
      camera.top = half;
      camera.bottom = -half;
      camera.updateProjectionMatrix();
      toScene(center.x, center.y, 0, camera.position).add(OFFSET);
      camera.updateMatrixWorld();
    },
  };
}

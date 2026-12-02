import { Euler, MathUtils, OrthographicCamera, Vector3 } from 'three';
import { toScene } from './coords.ts';

/** Rotation around the vertical axis: looking along the map diagonal. */
export const CAMERA_YAW = MathUtils.degToRad(45);
/** Tilt below the horizon. ~35.26° is true isometric. */
export const CAMERA_PITCH = MathUtils.degToRad(35.264);
/** Distance from the look-at point; only needs to clear the scene for an orthographic camera. */
const CAMERA_DISTANCE = 50;
/** Empty space around the framed area, as a fraction of its on-screen size. */
export const CAMERA_MARGIN = 0.08;
/**
 * The camera's fixed orientation: yaw, then tilt down, no roll. Billboards (health bars) copy it so they face the
 * camera without reading it each frame. Never mutate it.
 */
export const CAMERA_ROTATION = new Euler(-CAMERA_PITCH, CAMERA_YAW, 0, 'YXZ');

/** A rectangle on the ground, in sim tiles: `x, y` is its north-west corner. */
export interface GroundRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface IsoCamera {
  readonly camera: OrthographicCamera;
  /** Looks at the centre of `area` and fits the frustum so all of it stays visible, at the last viewport size. */
  frame(area: GroundRect): void;
  /** Fits the frustum to the viewport's aspect ratio so the framed area stays visible. */
  resize(width: number, height: number): void;
}

/** Offset from the look-at point to the camera, in scene units. */
const OFFSET = new Vector3(
  Math.cos(CAMERA_PITCH) * Math.sin(CAMERA_YAW),
  Math.sin(CAMERA_PITCH),
  Math.cos(CAMERA_PITCH) * Math.cos(CAMERA_YAW),
).multiplyScalar(CAMERA_DISTANCE);

/** An orthographic isometric camera framing the `width` × `height` tiles from the origin until `frame` moves it. */
export function createIsoCamera(width: number, height: number): IsoCamera {
  const camera = new OrthographicCamera(-1, 1, 1, -1, 0.1, CAMERA_DISTANCE * 2);
  camera.rotation.copy(CAMERA_ROTATION);
  // Half extents of the framed area in view space, independent of the viewport.
  let halfWidth = 0;
  let halfHeight = 0;
  let viewport = { width: 1, height: 1 };

  const resize = (width: number, height: number): void => {
    viewport = { width, height };
    const aspect = width / Math.max(height, 1);
    const half = Math.max(halfHeight, halfWidth / aspect) * (1 + CAMERA_MARGIN);
    camera.left = -half * aspect;
    camera.right = half * aspect;
    camera.top = half;
    camera.bottom = -half;
    camera.updateProjectionMatrix();
  };

  const frame = ({ x, y, width, height }: GroundRect): void => {
    toScene(x + width / 2, y + height / 2, 0, camera.position).add(OFFSET);
    camera.updateMatrixWorld();
    halfWidth = 0;
    halfHeight = 0;
    const corner = new Vector3();
    for (const [cx, cy] of [[x, y], [x + width, y], [x, y + height], [x + width, y + height]] as const) {
      toScene(cx, cy, 0, corner).applyMatrix4(camera.matrixWorldInverse);
      halfWidth = Math.max(halfWidth, Math.abs(corner.x));
      halfHeight = Math.max(halfHeight, Math.abs(corner.y));
    }
    resize(viewport.width, viewport.height);
  };

  frame({ x: 0, y: 0, width, height });
  return { camera, frame, resize };
}

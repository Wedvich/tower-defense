import { Euler, MathUtils, OrthographicCamera, Vector3 } from 'three';
import { toScene } from './coords.ts';

/** Rotation around the vertical axis: looking along the map diagonal. */
export const CAMERA_YAW = MathUtils.degToRad(45);
/** Tilt below the horizon. ~35.26° is true isometric. */
export const CAMERA_PITCH = MathUtils.degToRad(35.264);
/** Distance from the look-at point; only needs to clear the scene for an orthographic camera. */
const CAMERA_DISTANCE = 50;
/** Empty space around the map, as a fraction of its on-screen size. */
export const CAMERA_MARGIN = 0.08;
/**
 * The camera's fixed orientation: yaw, then tilt down, no roll. Billboards (health bars) copy it so they face the
 * camera without reading it each frame. Never mutate it.
 */
export const CAMERA_ROTATION = new Euler(-CAMERA_PITCH, CAMERA_YAW, 0, 'YXZ');

export interface IsoCamera {
  readonly camera: OrthographicCamera;
  /** Fits the frustum to the viewport's aspect ratio so the whole map stays visible. */
  resize(width: number, height: number): void;
}

/** An orthographic isometric camera looking at the centre of a `width` × `height` tile map. */
export function createIsoCamera(mapWidth: number, mapHeight: number): IsoCamera {
  const camera = new OrthographicCamera(-1, 1, 1, -1, 0.1, CAMERA_DISTANCE * 2);
  const target = toScene(mapWidth / 2, mapHeight / 2, 0, new Vector3());
  const offset = new Vector3(
    Math.cos(CAMERA_PITCH) * Math.sin(CAMERA_YAW),
    Math.sin(CAMERA_PITCH),
    Math.cos(CAMERA_PITCH) * Math.cos(CAMERA_YAW),
  ).multiplyScalar(CAMERA_DISTANCE);
  camera.position.copy(target).add(offset);
  camera.rotation.copy(CAMERA_ROTATION);
  camera.updateMatrixWorld();

  // Half extents of the map in view space, independent of the viewport.
  let halfWidth = 0;
  let halfHeight = 0;
  const corner = new Vector3();
  for (const [x, y] of [[0, 0], [mapWidth, 0], [0, mapHeight], [mapWidth, mapHeight]] as const) {
    toScene(x, y, 0, corner).applyMatrix4(camera.matrixWorldInverse);
    halfWidth = Math.max(halfWidth, Math.abs(corner.x));
    halfHeight = Math.max(halfHeight, Math.abs(corner.y));
  }

  return {
    camera,
    resize(width, height) {
      const aspect = width / Math.max(height, 1);
      const half = Math.max(halfHeight, halfWidth / aspect) * (1 + CAMERA_MARGIN);
      camera.left = -half * aspect;
      camera.right = half * aspect;
      camera.top = half;
      camera.bottom = -half;
      camera.updateProjectionMatrix();
    },
  };
}

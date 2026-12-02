import { DirectionalLight, type OrthographicCamera, Vector3 } from 'three';
import type { Point } from '../sim/index.ts';
import { CAMERA_YAW } from './camera.ts';
import { toScene } from './coords.ts';
import { groundAtNdc } from './pick.ts';

/** Sun direction from the centre of the view, in tiles: high, from the north-west. Only its direction matters. */
const SUN_OFFSET = { x: -6, y: -4, height: 14 } as const;
export const SHADOW_MAP_SIZE = 2048;
/** Ground beyond the screen edge the shadow box also covers, in tiles, so casters just off screen still shade it. */
const SHADOW_PAD = 1.5;
/**
 * Light-space depth kept free between the near plane and the visible ground nearest the sun, in tiles: room for the
 * tallest caster (~3 tiles) and for the `SHADOW_PAD` ground past the screen edge, which sits closer to the sun.
 */
export const SHADOW_CASTER_PAD = 5;
/** Depth kept past the visible ground farthest from the sun, in tiles, for anything a little below ground level. */
const SHADOW_FAR_PAD = 1;
const SHADOW_NEAR = 0.5;
/**
 * The ground direction that points up the screen. The shadow camera uses it as its up, so its box lines up with the
 * visible ground and wastes few texels.
 */
const SCREEN_UP = new Vector3(-Math.sin(CAMERA_YAW), 0, -Math.cos(CAMERA_YAW));

export function createSun(): DirectionalLight {
  const sun = new DirectionalLight(0xffffff, 2.2);
  sun.castShadow = true;
  sun.shadow.mapSize.set(SHADOW_MAP_SIZE, SHADOW_MAP_SIZE);
  sun.shadow.camera.near = SHADOW_NEAR;
  sun.shadow.camera.up.copy(SCREEN_UP);
  return sun;
}

const corner = new Vector3();
const axis = new Vector3();

/**
 * Points the sun at `center` and fits its shadow box to the ground `camera` shows, in width, height and depth, so
 * shadows stay as sharp at any map size and zoom and follow the view. The box moves in whole shadow texels, so shadow
 * edges don't shimmer while panning.
 */
export function aimSun(sun: DirectionalLight, camera: OrthographicCamera, center: Point): void {
  const shadow = sun.shadow.camera;
  toScene(center.x, center.y, 0, sun.target.position);
  toScene(center.x + SUN_OFFSET.x, center.y + SUN_OFFSET.y, SUN_OFFSET.height, sun.position);
  shadow.position.copy(sun.position);
  shadow.lookAt(sun.target.position);
  shadow.updateMatrixWorld();

  // The visible ground is symmetric about the target, so the box is too. Depth along the light is -z in light space.
  let halfWidth = 0;
  let halfHeight = 0;
  let nearest = Infinity;
  let farthest = -Infinity;
  for (const [x, y] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) {
    const ground = groundAtNdc(camera, x, y);
    if (ground === null) continue;
    toScene(ground.x, ground.y, 0, corner).applyMatrix4(shadow.matrixWorldInverse);
    halfWidth = Math.max(halfWidth, Math.abs(corner.x));
    halfHeight = Math.max(halfHeight, Math.abs(corner.y));
    nearest = Math.min(nearest, -corner.z);
    farthest = Math.max(farthest, -corner.z);
  }
  halfWidth += SHADOW_PAD;
  halfHeight += SHADOW_PAD;
  shadow.left = -halfWidth;
  shadow.right = halfWidth;
  shadow.top = halfHeight;
  shadow.bottom = -halfHeight;

  // Slide the sun along its own direction until the nearest visible ground is `SHADOW_CASTER_PAD` past the near
  // plane. The move is perpendicular to both snapped axes below, so it leaves the texel snapping intact.
  if (Number.isFinite(nearest)) {
    const back = SHADOW_NEAR + SHADOW_CASTER_PAD - nearest;
    axis.subVectors(sun.position, sun.target.position).normalize().multiplyScalar(back);
    sun.position.add(axis);
    shadow.far = farthest + back + SHADOW_FAR_PAD;
  }
  shadow.updateProjectionMatrix();

  // Snap the target to the shadow map's texel grid in light space; sun and target move together, so the light's
  // direction stays put.
  for (const [column, half] of [[0, halfWidth], [1, halfHeight]] as const) {
    axis.setFromMatrixColumn(shadow.matrixWorld, column);
    const texel = (2 * half) / SHADOW_MAP_SIZE;
    const along = sun.target.position.dot(axis);
    const offset = along - Math.round(along / texel) * texel;
    axis.multiplyScalar(-offset);
    sun.target.position.add(axis);
    sun.position.add(axis);
  }
}

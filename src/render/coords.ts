import type { Vector3 } from 'three';

/** The one place sim ground coordinates (x, y) map to Three.js (x, elevation, y). */
export function toScene(x: number, y: number, elevation: number, out: Vector3): Vector3 {
  return out.set(x, elevation, y);
}

/**
 * Sim heading (0 = +x, clockwise seen from above) to a rotation around Three's +y.
 * Sim +y is Three +z, and a positive Three yaw turns +x towards -z, hence the sign flip.
 */
export function toSceneYaw(angle: number): number {
  return -angle;
}

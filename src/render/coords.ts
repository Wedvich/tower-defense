import type { Vector3 } from 'three';

/** The one place sim ground coordinates (x, y) map to Three.js (x, elevation, y). */
export function toScene(x: number, y: number, elevation: number, out: Vector3): Vector3 {
  return out.set(x, elevation, y);
}

/** Inverse of `toScene`: a Three.js point back to sim ground coordinates and elevation. */
export function fromScene(point: Vector3): { readonly x: number; readonly y: number; readonly elevation: number } {
  return { x: point.x, y: point.z, elevation: point.y };
}

/**
 * Sim heading (0 = +x, clockwise seen from above) to a rotation around Three's +y.
 * Sim +y is Three +z, and a positive Three yaw turns +x towards -z, hence the sign flip.
 */
export function toSceneYaw(angle: number): number {
  return -angle;
}

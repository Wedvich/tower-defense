import type { Vector3 } from 'three';

/** The one place sim ground coordinates (x, y) map to Three.js (x, elevation, y). */
export function toScene(x: number, y: number, elevation: number, out: Vector3): Vector3 {
  return out.set(x, elevation, y);
}

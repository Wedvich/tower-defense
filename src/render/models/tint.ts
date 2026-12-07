import { Color, type BufferAttribute, type InterleavedBufferAttribute } from 'three';
import type { StatusTint } from './looks.ts';

/**
 * Name of the per-instance `vec4` attribute holding an instanced enemy's status tint, on every enemy body mesh beside
 * `INSTANCE_FADE` (item size 4). `DitherPartsMaterial` mixes the part's colour towards the tint colour by the tint
 * amount, in linear light, exactly as `setStatusTint` does for a model, so a `STATUS_TINT` row looks the same on both.
 *
 * Layout `(amount, r, g, b)`, colour linear. The amount sits in x because x is 0 both in a slot never written (a fresh
 * zero-filled buffer) and when the attribute is missing (WebGL reads `(0, 0, 0, 1)`): either way the part draws
 * untinted. So plumbing needn't write slots it never uses, but should write each slot it uses every frame (null when
 * untinted), and only through `writeInstanceTint`, never by hand.
 */
export const INSTANCE_TINT = 'instanceTint';

const linearTints = new WeakMap<StatusTint, Color>();

/**
 * Writes `tint` (a `STATUS_TINT` row, or null for none) into slot `index` of an `INSTANCE_TINT` attribute. Leaves
 * `needsUpdate` to the caller, who sets it once per frame. Rows are cached by identity, as in `setStatusTint`.
 */
export function writeInstanceTint(
  attribute: BufferAttribute | InterleavedBufferAttribute,
  index: number,
  tint: StatusTint | null,
): void {
  if (attribute.itemSize !== 4) throw new Error(`writeInstanceTint: ${INSTANCE_TINT} needs item size 4, got ${attribute.itemSize}`);
  if (tint === null || tint.amount <= 0) {
    attribute.setXYZW(index, 0, 0, 0, 0);
    return;
  }
  let linear = linearTints.get(tint);
  if (linear === undefined) {
    // `Color.set` takes the hex as sRGB and stores linear, as `setStatusTint`'s mix does.
    linear = new Color(tint.color);
    linearTints.set(tint, linear);
  }
  attribute.setXYZW(index, tint.amount, linear.r, linear.g, linear.b);
}

import {
  Color,
  Group,
  MathUtils,
  type Matrix4,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  Quaternion,
  Vector3,
  type Object3D,
} from 'three';
import { mergeParts } from './merge.ts';
import { MATERIALS, PALETTE } from './palette.ts';
import type { InstancedPart } from './props.ts';

/** Width of the fill at full health, in tiles: about a grunt's width. */
export const HEALTH_BAR_WIDTH = 0.56;
/** Height of the fill, in tiles. */
export const HEALTH_BAR_HEIGHT = 0.1;
/** Dark frame around the track, in tiles; thick enough to outline the bar against grass and path. */
export const HEALTH_BAR_FRAME = 0.03;
/** Track and fill sit this far in front of the frame (+z) so the layers never z-fight. */
const LAYER_GAP = 0.002;

/** At or below this fraction the fill is fully `healthLow`, so a badly hurt enemy reads as red, not orange. */
const LOW_FRACTION = 0.25;
const MID_FRACTION = 0.5;

const high = new Color(PALETTE.healthHigh);
const mid = new Color(PALETTE.healthMid);
const low = new Color(PALETTE.healthLow);

// Built once; every bar shares these. Frame then track, one mesh: triangles draw in that order, so the track also wins any depth tie.
const backingGeometry = mergeParts([
  {
    geometry: new PlaneGeometry(HEALTH_BAR_WIDTH + 2 * HEALTH_BAR_FRAME, HEALTH_BAR_HEIGHT + 2 * HEALTH_BAR_FRAME),
    color: PALETTE.healthFrame,
  },
  {
    geometry: new PlaneGeometry(HEALTH_BAR_WIDTH, HEALTH_BAR_HEIGHT).translate(0, 0, LAYER_GAP),
    color: PALETTE.healthTrack,
  },
]);
// The fill spans x in [0, 1] so scaling x shrinks it toward its left edge.
const fillGeometry = new PlaneGeometry(1, HEALTH_BAR_HEIGHT).translate(0.5, 0, 0);

/**
 * `instanced('indicator.healthbar')`: `backing` and `fill` on the model's own geometries, unlit, casting no shadow and
 * facing +z. Place the fill with `healthBarFill`, which also gives its `instanceColor`. Both dither by `INSTANCE_FADE`,
 * so an enemy's bar fades in with it, as the model's does under `setSpawnFade`.
 */
export const HEALTH_BAR_PARTS: readonly InstancedPart[] = [
  {
    name: 'backing',
    geometry: backingGeometry,
    material: MATERIALS.instancedHealthBacking,
    castShadow: false,
    receiveShadow: false,
  },
  { name: 'fill', geometry: fillGeometry, material: MATERIALS.instancedHealthFill, castShadow: false, receiveShadow: false },
];
// Left edge of the track, in front of it; the fill sits here in both the model and the instanced bar.
const fillPosition = new Vector3(-HEALTH_BAR_WIDTH / 2, 0, 2 * LAYER_GAP);
const noRotation = new Quaternion();
const fillScale = new Vector3();

interface Fill {
  readonly mesh: Mesh;
  /** The bar's own fill material, kept here: a look or spawn fade swaps `mesh.material` for a while. */
  readonly material: MeshBasicMaterial;
}

// Each bar's fill, so setHealthBarFraction needs no scene search per call. Weak: dropped bars are collected.
const fills = new WeakMap<Object3D, Fill>();

/**
 * `indicator.healthbar`: flat bar in the XY plane facing +z, origin at its centre; ~0.62 × 0.16 tiles, 2 draw calls: the
 * frame and track merged into one vertex-coloured mesh, and the fill.
 * Unlit and casts no shadow. Starts full; drive it with `setHealthBarFraction`.
 *
 * Named parts:
 * - `fill`: the coloured bar. Owns its material (one per bar), so it can be recoloured without touching other bars.
 */
export function createHealthBar(): Group {
  const bar = new Group();
  bar.name = 'indicator.healthbar';

  const backing = new Mesh(backingGeometry, MATERIALS.healthBacking);
  const material = new MeshBasicMaterial();
  const fill = new Mesh(fillGeometry, material);
  fill.name = 'fill';
  fill.position.copy(fillPosition);
  // Layers are only LAYER_GAP apart; draw order settles them if depth ever ties.
  fill.renderOrder = 1;

  bar.add(backing, fill);
  fills.set(bar, { mesh: fill, material });
  setHealthBarFraction(bar, 1);
  return bar;
}

/** Colour of the fill at `fraction` (already clamped): healthHigh at 1, healthMid at 0.5, healthLow at 0.25 and below. */
function rampColor(fraction: number, target: Color): Color {
  if (fraction >= MID_FRACTION) return target.lerpColors(mid, high, (fraction - MID_FRACTION) / (1 - MID_FRACTION));
  if (fraction <= LOW_FRACTION) return target.copy(low);
  return target.lerpColors(low, mid, (fraction - LOW_FRACTION) / (MID_FRACTION - LOW_FRACTION));
}

/** Width of the fill at `fraction` of full health, and its colour into `color`. Clamps to [0, 1]; NaN counts as 0. */
function fillLayout(fraction: number, color: Color): number {
  const clamped = Number.isNaN(fraction) ? 0 : MathUtils.clamp(fraction, 0, 1);
  rampColor(clamped, color);
  return clamped * HEALTH_BAR_WIDTH;
}

/**
 * Shows `fraction` of full health on a bar from `createHealthBar`: the fill shrinks from the right, keeping its left
 * edge fixed, and runs green → yellow → red. `fraction` is clamped to [0, 1]; NaN counts as 0.
 */
export function setHealthBarFraction(bar: Object3D, fraction: number): void {
  const fill = fills.get(bar);
  if (fill === undefined) {
    throw new Error(`'${bar.name}' is not an indicator.healthbar: it has no fill`);
  }
  const width = fillLayout(fraction, fill.material.color);
  // Hidden at 0 so the renderer skips a zero-width mesh.
  fill.mesh.visible = width > 0;
  fill.mesh.scale.x = width;
}

/**
 * The instanced counterpart of `setHealthBarFraction`, for the `fill` part of `instanced('indicator.healthbar')`:
 * writes the fill instance's matrix relative to the bar's origin (left edge fixed, in front of the backing, zero width
 * at 0) and its colour. Same clamping as `setHealthBarFraction`. Allocates nothing.
 */
export function healthBarFill(fraction: number, out: { readonly matrix: Matrix4; readonly color: Color }): void {
  const width = fillLayout(fraction, out.color);
  out.matrix.compose(fillPosition, noRotation, fillScale.set(width, 1, 1));
}

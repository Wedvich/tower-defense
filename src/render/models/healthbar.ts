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
import { ARMOUR_CORRODED, ARMOUR_STEEL, MATERIALS, PALETTE } from './palette.ts';
import type { InstancedPart } from './props.ts';

/** Width of the fill at full health, in tiles: about a grunt's width. */
export const HEALTH_BAR_WIDTH = 0.56;
/** Height of the fill, in tiles. */
export const HEALTH_BAR_HEIGHT = 0.1;
/** Dark frame around the track, in tiles; thick enough to outline the bar against grass and path. */
export const HEALTH_BAR_FRAME = 0.03;
/** Track and fill sit this far in front of the frame (+z) so the layers never z-fight. */
const LAYER_GAP = 0.002;

/**
 * Gap between the health fill and the armour segment, in tiles, where the dark track shows through as a divider:
 * steel and the full-health green are about as light as each other, so without it the boundary vanishes in greyscale.
 * Taken from the armour segment's left end, never more than half the segment, so a sliver of armour stays steel.
 */
export const HEALTH_BAR_DIVIDER = 0.02;

/** At or below this fraction the fill is fully `healthLow`, so a badly hurt enemy reads as red, not orange. */
const LOW_FRACTION = 0.25;
const MID_FRACTION = 0.5;

const high = new Color(PALETTE.healthHigh);
const mid = new Color(PALETTE.healthMid);
const low = new Color(PALETTE.healthLow);
const steel = new Color(ARMOUR_STEEL);
const corrodedSteel = new Color(ARMOUR_CORRODED);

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
// The armour segment spans the whole track, between the frame and the track, so it hides behind the track until
// `armourBarFill` scales it and brings it forward: unplaced instances leave the bar as it was before armour.
const ARMOUR_DEPTH = LAYER_GAP / 2;
const armourGeometry = new PlaneGeometry(HEALTH_BAR_WIDTH, HEALTH_BAR_HEIGHT).translate(0, 0, ARMOUR_DEPTH);

/**
 * `instanced('indicator.healthbar')`: `backing`, `fill` and `armour` on the model's own geometries, unlit, casting no
 * shadow and facing +z. Place the fill with `healthBarFill` and the armour with `armourBarFill`, which also give their
 * `instanceColor`s. All dither by `INSTANCE_FADE`, so an enemy's bar fades in with it, as the model's does under
 * `setSpawnFade`.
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
  { name: 'armour', geometry: armourGeometry, material: MATERIALS.instancedHealthFill, castShadow: false, receiveShadow: false },
];
// Left edge of the track, in front of it; the fill sits here in both the model and the instanced bar.
const fillPosition = new Vector3(-HEALTH_BAR_WIDTH / 2, 0, 2 * LAYER_GAP);
const noRotation = new Quaternion();
const fillScale = new Vector3();
const armourPosition = new Vector3();
const armourScale = new Vector3();

interface Fill {
  readonly mesh: Mesh;
  /** The bar's own fill material, kept here: a look or spawn fade swaps `mesh.material` for a while. */
  readonly material: MeshBasicMaterial;
}

// Each bar's fill and armour, so the setters need no scene search per call. Weak: dropped bars are collected.
const fills = new WeakMap<Object3D, Fill>();
const armours = new WeakMap<Object3D, Fill>();

/**
 * `indicator.healthbar`: flat bar in the XY plane facing +z, origin at its centre; ~0.62 × 0.16 tiles, up to 3 draw
 * calls: the frame and track merged into one vertex-coloured mesh, the fill, and the armour segment when shown.
 * Unlit and casts no shadow. Starts full with no armour; drive it with `setHealthBarFraction` and `setHealthBarArmour`.
 *
 * Named parts:
 * - `fill`: the coloured bar. Owns its material (one per bar), so it can be recoloured without touching other bars.
 * - `armour`: the steel segment after the fill. Owns its material like `fill`; hidden while there's no armour.
 */
export function createHealthBar(): Group {
  const bar = new Group();
  bar.name = 'indicator.healthbar';

  const backing = new Mesh(backingGeometry, MATERIALS.unlitParts);
  const material = new MeshBasicMaterial();
  const fill = new Mesh(fillGeometry, material);
  fill.name = 'fill';
  fill.position.copy(fillPosition);
  // Layers are only LAYER_GAP apart; draw order settles them if depth ever ties.
  fill.renderOrder = 1;

  const armourMaterial = new MeshBasicMaterial();
  const armour = new Mesh(armourGeometry, armourMaterial);
  armour.name = 'armour';

  bar.add(backing, fill, armour);
  fills.set(bar, { mesh: fill, material });
  armours.set(bar, { mesh: armour, material: armourMaterial });
  setHealthBarFraction(bar, 1, 1);
  setHealthBarArmour(bar, 1, 0, false);
  return bar;
}

/** Colour of the fill at `fraction` (already clamped): healthHigh at 1, healthMid at 0.5, healthLow at 0.25 and below. */
function rampColor(fraction: number, target: Color): Color {
  if (fraction >= MID_FRACTION) return target.lerpColors(mid, high, (fraction - MID_FRACTION) / (1 - MID_FRACTION));
  if (fraction <= LOW_FRACTION) return target.copy(low);
  return target.lerpColors(low, mid, (fraction - LOW_FRACTION) / (MID_FRACTION - LOW_FRACTION));
}

/** Clamps to [0, 1]; NaN counts as 0. */
function unit(value: number): number {
  return Number.isNaN(value) ? 0 : MathUtils.clamp(value, 0, 1);
}

/** Width of the fill at `widthShare` of the bar, and its colour at `healthFraction` of full health into `color`. */
function fillLayout(widthShare: number, healthFraction: number, color: Color): number {
  rampColor(unit(healthFraction), color);
  return unit(widthShare) * HEALTH_BAR_WIDTH;
}

/**
 * The armour segment's placement relative to the bar's origin into `position` and `scale`, and its colour into
 * `color`. `start` is health's share of the full width and `fraction` armour's, both clamped to [0, 1]; the segment is
 * cut at the bar's right edge, and its steel starts `HEALTH_BAR_DIVIDER` after `start` to leave the divider. Returns the
 * steel's width in tiles.
 */
function armourLayout(start: number, fraction: number, corroded: boolean, position: Vector3, scale: Vector3, color: Color): number {
  const left = unit(start);
  const segment = Math.min(unit(fraction), 1 - left) * HEALTH_BAR_WIDTH;
  const divider = Math.min(HEALTH_BAR_DIVIDER, segment / 2);
  const width = segment - divider;
  color.copy(corroded ? corrodedSteel : steel);
  // The geometry spans the track, centred, behind it; this scales it to the steel and brings it level with the fill.
  position.set((left - 0.5) * HEALTH_BAR_WIDTH + divider + width / 2, 0, fillPosition.z - ARMOUR_DEPTH);
  scale.set(width / HEALTH_BAR_WIDTH, 1, 1);
  return width;
}

/**
 * Shows health on a bar from `createHealthBar`. `widthShare` (health's share of the bar's full width, max health + max
 * armour) alone sets the fill's width, which shrinks from the right, keeping its left edge fixed. `healthFraction`
 * (health / max health) alone sets its colour, green → yellow → red, so a full-health armoured enemy reads as healthy.
 * Without armour the two are equal. Each is clamped to [0, 1]; NaN counts as 0.
 */
export function setHealthBarFraction(bar: Object3D, widthShare: number, healthFraction: number): void {
  const fill = fills.get(bar);
  if (fill === undefined) {
    throw new Error(`'${bar.name}' is not an indicator.healthbar: it has no fill`);
  }
  const width = fillLayout(widthShare, healthFraction, fill.material.color);
  // Hidden at 0 so the renderer skips a zero-width mesh.
  fill.mesh.visible = width > 0;
  fill.mesh.scale.x = width;
}

/**
 * The instanced counterpart of `setHealthBarFraction`, for the `fill` part of `instanced('indicator.healthbar')`:
 * writes the fill instance's matrix relative to the bar's origin (left edge fixed, in front of the backing, zero width
 * at 0) and its colour, from the same two numbers with the same clamping as `setHealthBarFraction`. Allocates nothing.
 */
export function healthBarFill(
  widthShare: number,
  healthFraction: number,
  out: { readonly matrix: Matrix4; readonly color: Color },
): void {
  const width = fillLayout(widthShare, healthFraction, out.color);
  out.matrix.compose(fillPosition, noRotation, fillScale.set(width, 1, 1));
}

/**
 * Shows armour on a bar from `createHealthBar`: a segment right after the health fill, `start` (health's share of the
 * bar's full width, max health + max armour) from the left edge and `fraction` (armour's share) wide. Steel grey, or
 * acid green while `corroded`, after a `HEALTH_BAR_DIVIDER` gap where the dark track marks the boundary. Hidden at 0,
 * so a bar without armour is as before, divider included. Shares are clamped to [0, 1]; NaN counts as 0. Pass the same
 * `widthShare` as `setHealthBarFraction`'s as `start`, so the segment starts where the fill ends.
 */
export function setHealthBarArmour(bar: Object3D, start: number, fraction: number, corroded: boolean): void {
  const armour = armours.get(bar);
  if (armour === undefined) {
    throw new Error(`'${bar.name}' is not an indicator.healthbar: it has no armour`);
  }
  const width = armourLayout(start, fraction, corroded, armour.mesh.position, armour.mesh.scale, armour.material.color);
  armour.mesh.visible = width > 0;
}

/**
 * The instanced counterpart of `setHealthBarArmour`, for the `armour` part of `instanced('indicator.healthbar')`:
 * writes the armour instance's matrix relative to the bar's origin and its colour, with the same layout and clamping.
 * At 0 the instance has zero width. Allocates nothing.
 */
export function armourBarFill(
  start: number,
  fraction: number,
  corroded: boolean,
  out: { readonly matrix: Matrix4; readonly color: Color },
): void {
  armourLayout(start, fraction, corroded, armourPosition, armourScale, out.color);
  out.matrix.compose(armourPosition, noRotation, armourScale);
}

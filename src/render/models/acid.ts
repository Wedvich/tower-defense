import { CylinderGeometry, IcosahedronGeometry, Matrix4, type BufferGeometry, type Group } from 'three';
import { BARREL_LENGTH } from '../../sim/index.ts';
import { mergeParts, type Part } from './merge.ts';
import { FINISHES, PALETTE } from './palette.ts';
import { BARREL_TUCK, HEAD_BASE, MUZZLE_Y, assembleTower } from './tower.ts';

// The acid tower (#651) reads apart from `tower.basic` by shape first: a broad, round vat where the basic has a slim,
// tapered column, and a glowing glass globe where it has a box housing. Colour second: sickly green and copper against
// steel and brass. The head pivot and nozzle are `tower.basic`'s (assembleTower), since they are shot geometry.

// The nozzle, in pivot space: a copper pipe out of the globe narrowing to a dark spout with a glowing lip at
// `BARREL_LENGTH`. The pipe runs `BARREL_TUCK` back into the globe so its back end stays hidden when pitched.
const SPOUT_START = 0.2;
const LIP_LENGTH = 0.025;
const pipeGeometry = new CylinderGeometry(0.06, 0.065, SPOUT_START + BARREL_TUCK, 6, 1, true)
  .rotateZ(-Math.PI / 2)
  .translate((SPOUT_START - BARREL_TUCK) / 2, 0, 0);
const SPOUT_LENGTH = BARREL_LENGTH - LIP_LENGTH - SPOUT_START;
const spoutGeometry = new CylinderGeometry(0.035, 0.06, SPOUT_LENGTH, 6)
  .rotateZ(-Math.PI / 2)
  .translate(SPOUT_START + SPOUT_LENGTH / 2, 0, 0);
const lipGeometry = new CylinderGeometry(0.045, 0.045, LIP_LENGTH, 6)
  .rotateZ(-Math.PI / 2)
  .translate(BARREL_LENGTH - LIP_LENGTH / 2, 0, 0);

// The vat, in tower space: a stone foot, a broad green tank with copper hoops and a dark lid, a copper neck up to the head.
const VAT_BOTTOM = 0.1;
const VAT_HEIGHT = 0.5;
const VAT_RADIUS_TOP = 0.36;
const VAT_RADIUS_BOTTOM = 0.38;
const LID_TOP = VAT_BOTTOM + VAT_HEIGHT + 0.1;
const footGeometry = new CylinderGeometry(0.42, 0.45, VAT_BOTTOM, 8).translate(0, VAT_BOTTOM / 2, 0);
const vatGeometry = new CylinderGeometry(VAT_RADIUS_TOP, VAT_RADIUS_BOTTOM, VAT_HEIGHT, 10).translate(
  0,
  VAT_BOTTOM + VAT_HEIGHT / 2,
  0,
);
const lidGeometry = new CylinderGeometry(0.28, VAT_RADIUS_TOP + 0.01, 0.1, 10).translate(0, LID_TOP - 0.05, 0);
const NECK_HEIGHT = HEAD_BASE + 0.04 - LID_TOP;
const neckGeometry = new CylinderGeometry(0.15, 0.19, NECK_HEIGHT, 8, 1, true).translate(0, LID_TOP + NECK_HEIGHT / 2, 0);
// A tap at the back: a dark stub with a copper wheel, so the vat's rear isn't a bare cylinder.
const tapGeometry = new CylinderGeometry(0.04, 0.04, 0.1, 6).rotateZ(Math.PI / 2).translate(-0.42, 0.24, 0);
const tapWheelGeometry = new CylinderGeometry(0.06, 0.06, 0.02, 6).rotateZ(Math.PI / 2).translate(-0.47, 0.24, 0);

/** A copper hoop hugging the tapered vat at height `y`, with the vat's ten sides so it wraps flush. */
function hoop(y: number): BufferGeometry {
  const radius = VAT_RADIUS_BOTTOM - ((VAT_RADIUS_BOTTOM - VAT_RADIUS_TOP) * (y - VAT_BOTTOM)) / VAT_HEIGHT;
  return new CylinderGeometry(radius + 0.02, radius + 0.02, 0.05, 10, 1, true).translate(0, y, 0);
}

// The head, in head space: a copper collar, the glass globe of glowing acid with a copper band at the nozzle, and a
// copper cap with a dark vent on top. The globe's front meets the nozzle's pivot, so the nozzle springs from it.
const GLOBE_X = -0.03;
const GLOBE_Y = MUZZLE_Y + 0.02;
const GLOBE_RADIUS = 0.21;
const GLOBE_TOP = GLOBE_Y + GLOBE_RADIUS;
const collarGeometry = new CylinderGeometry(0.2, 0.22, 0.06, 10).translate(GLOBE_X, 0.02, 0);
const globeGeometry = new IcosahedronGeometry(GLOBE_RADIUS, 1).translate(GLOBE_X, GLOBE_Y, 0);
const bandGeometry = new CylinderGeometry(GLOBE_RADIUS + 0.015, GLOBE_RADIUS + 0.015, 0.05, 10, 1, true).translate(
  GLOBE_X,
  MUZZLE_Y,
  0,
);
const capGeometry = new CylinderGeometry(0.08, 0.13, 0.08, 8).translate(GLOBE_X, GLOBE_TOP - 0.01, 0);
const CAP_TOP = GLOBE_TOP + 0.03;
const ventGeometry = new CylinderGeometry(0.03, 0.06, 0.1, 6).translate(GLOBE_X, CAP_TOP + 0.05, 0);

// Tier 2: more piping and a second glass bulb above the globe, joined to it by a neck pipe and two side pipes. The
// side pipes stand off the globe's flanks (±z), clear of the nozzle when pitched, and make the top broad enough to read
// zoomed out, where a lone thin neck would vanish (#632). All of it is head, so it turns with the aim.
const BULB_RADIUS = 0.17;
const BULB_Y = 0.74;
const BULB_TOP = BULB_Y + BULB_RADIUS;
const SIDE_PIPE_Z = 0.27;
const PIPE_RADIUS = 0.05;
const upperNeckGeometry = new CylinderGeometry(0.05, 0.05, BULB_Y - CAP_TOP, 6, 1, true).translate(
  GLOBE_X,
  (CAP_TOP + BULB_Y) / 2,
  0,
);
const bulbGeometry = new IcosahedronGeometry(BULB_RADIUS, 0).translate(GLOBE_X, BULB_Y, 0);
const bulbBandGeometry = new CylinderGeometry(BULB_RADIUS + 0.015, BULB_RADIUS + 0.015, 0.04, 10, 1, true).translate(
  GLOBE_X,
  BULB_Y,
  0,
);
const topVentGeometry = new CylinderGeometry(0.04, 0.08, 0.12, 6).translate(GLOBE_X, BULB_TOP + 0.04, 0);
// Built at +z; `flankRight` turns a copy to -z. A riser up the globe's flank and two stubs: one into the globe, one into the bulb.
const riserGeometry = new CylinderGeometry(PIPE_RADIUS, PIPE_RADIUS, BULB_Y - GLOBE_Y + PIPE_RADIUS, 6).translate(
  GLOBE_X,
  (GLOBE_Y + BULB_Y) / 2,
  SIDE_PIPE_Z,
);
const lowerStubGeometry = new CylinderGeometry(PIPE_RADIUS, PIPE_RADIUS, 0.1, 6, 1, true)
  .rotateX(Math.PI / 2)
  .translate(GLOBE_X, GLOBE_Y, SIDE_PIPE_Z - 0.05);
const UPPER_STUB_LENGTH = SIDE_PIPE_Z - BULB_RADIUS + 0.03;
const upperStubGeometry = new CylinderGeometry(PIPE_RADIUS, PIPE_RADIUS, UPPER_STUB_LENGTH, 6, 1, true)
  .rotateX(Math.PI / 2)
  .translate(GLOBE_X, BULB_Y, SIDE_PIPE_Z - UPPER_STUB_LENGTH / 2);
// A half turn about the globe's axis, not a mirror: a negative scale would turn the faces inside out.
const flankRight = new Matrix4()
  .makeTranslation(GLOBE_X, 0, 0)
  .multiply(new Matrix4().makeRotationY(Math.PI))
  .multiply(new Matrix4().makeTranslation(-GLOBE_X, 0, 0));
// Two copper pipes down the vat's back diagonals, from the foot into the lid, with an elbow at the top.
const VAT_PIPE_RADIUS = 0.41;
const VAT_PIPE_ANGLES = [(3 * Math.PI) / 4, (5 * Math.PI) / 4] as const;
const VAT_PIPE_BOTTOM = VAT_BOTTOM;
const VAT_PIPE_TOP = LID_TOP - 0.03;
const vatPipeGeometry = new CylinderGeometry(PIPE_RADIUS, PIPE_RADIUS, VAT_PIPE_TOP - VAT_PIPE_BOTTOM, 6, 1, true).translate(
  VAT_PIPE_RADIUS,
  (VAT_PIPE_BOTTOM + VAT_PIPE_TOP) / 2,
  0,
);
const elbowGeometry = new CylinderGeometry(PIPE_RADIUS, PIPE_RADIUS, 0.14, 6)
  .rotateZ(Math.PI / 2)
  .translate(VAT_PIPE_RADIUS - 0.05, VAT_PIPE_TOP, 0);
const stepGeometry = new CylinderGeometry(0.46, 0.48, 0.05, 8).translate(0, 0.025, 0);

function aroundVat(angle: number): Matrix4 {
  return new Matrix4().makeRotationY(angle);
}

const copper = (geometry: BufferGeometry, matrix?: Matrix4): Part => ({
  geometry,
  color: PALETTE.copper,
  finish: FINISHES.metal,
  ...(matrix === undefined ? {} : { matrix }),
});
const dark = (geometry: BufferGeometry): Part => ({ geometry, color: PALETTE.towerDark, finish: FINISHES.metal });
const glow = (geometry: BufferGeometry): Part => ({ geometry, color: PALETTE.acidGlow, finish: FINISHES.unlit });

const nozzleGeometry = mergeParts([copper(pipeGeometry), dark(spoutGeometry), glow(lipGeometry)]);
const vatParts: readonly Part[] = [
  { geometry: footGeometry, color: PALETTE.towerStone, finish: FINISHES.flat },
  { geometry: vatGeometry, color: PALETTE.acidVat, finish: FINISHES.flat },
  dark(lidGeometry),
  copper(neckGeometry),
  dark(tapGeometry),
  copper(tapWheelGeometry),
];
const headParts: readonly Part[] = [
  copper(collarGeometry),
  glow(globeGeometry),
  copper(bandGeometry),
  copper(capGeometry),
  dark(ventGeometry),
];

const tier1 = {
  base: mergeParts([...vatParts, copper(hoop(0.2)), copper(hoop(0.5))]),
  head: mergeParts(headParts),
  barrel: nozzleGeometry,
};
const tier2 = {
  base: mergeParts([
    { geometry: stepGeometry, color: PALETTE.towerStone, finish: FINISHES.flat },
    ...vatParts,
    copper(hoop(0.18)),
    copper(hoop(0.35)),
    copper(hoop(0.52)),
    ...VAT_PIPE_ANGLES.flatMap((angle) => [
      copper(vatPipeGeometry, aroundVat(angle)),
      copper(elbowGeometry, aroundVat(angle)),
    ]),
  ]),
  head: mergeParts([
    ...headParts,
    copper(upperNeckGeometry),
    glow(bulbGeometry),
    copper(bulbBandGeometry),
    dark(topVentGeometry),
    ...[undefined, flankRight].flatMap((side) => [
      copper(riserGeometry, side),
      copper(lowerStubGeometry, side),
      copper(upperStubGeometry, side),
    ]),
  ]),
  barrel: nozzleGeometry,
};

/**
 * `tower.acid`: a squat green vat on a stone foot, with a glass globe of glowing acid for a head; ~0.9 tiles wide,
 * ~1.3 tall. Broad and round where `tower.basic` is a slim column and box, green and copper where it is steel and
 * brass. Three merged, vertex-coloured meshes, one per moving part: three draw calls, each casting a shadow.
 *
 * Named parts, placed exactly as `tower.basic`'s (shot geometry):
 * - `base`: mesh of the foot, vat, hoops, lid, neck and tap.
 * - `head`: mesh of the collar, globe, band, cap and vent, parent of `barrel`. Rotate around y to aim; pivots on the
 *   tower's axis.
 * - `barrel`: mesh of the nozzle (copper pipe, dark spout, glowing lip), child of `head`, `BARREL_LENGTH` long. Set
 *   `rotation.z` to pitch it, positive nose up; pivots at `BARREL_PIVOT_OFFSET` forward on the head's axis, at
 *   `MUZZLE_HEIGHT`, on the globe's front.
 */
export function createAcidTower(): Group {
  return assembleTower('tower.acid', tier1);
}

/**
 * `tower.acid.2`: `tower.acid` upgraded; ~0.96 tiles wide, ~1.75 tall. A wider stone step, a third hoop and two copper
 * pipes down the vat's back. Above the globe a neck pipe rises to a second glowing bulb, and two side pipes climb the
 * globe's flanks into it: a broad still on top, part of `head`, so it turns with the aim. Same named parts, same three
 * draw calls; the head pivot and nozzle are `tower.acid`'s, unchanged.
 */
export function createAcidTowerTier2(): Group {
  return assembleTower('tower.acid.2', tier2);
}

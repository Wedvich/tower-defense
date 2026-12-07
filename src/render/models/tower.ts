import { BoxGeometry, ConeGeometry, CylinderGeometry, Group, Matrix4, Mesh, OctahedronGeometry, type BufferGeometry } from 'three';
import { BARREL_LENGTH, BARREL_PIVOT_OFFSET, MUZZLE_HEIGHT } from '../../sim/index.ts';
import { mergeParts } from './merge.ts';
import { FINISHES, MATERIALS, PALETTE } from './palette.ts';

// The barrel's shape is the sim's shot geometry (sim/config.ts): the sim fires along it, so the model draws the same numbers.

/** Pivot of the `head` group, shared by every tower model; head parts are placed relative to it. */
export const HEAD_BASE = 0.8;
/** `MUZZLE_HEIGHT` in head space: where the barrel pivots. */
export const MUZZLE_Y = MUZZLE_HEIGHT - HEAD_BASE;

// Barrel parts are built in pivot space. The barrel runs 0.12 back into the housing, with its taper continued, so its
// back end stays hidden when pitched; at pitch 0 the visible part is unchanged.
export const BARREL_TUCK = 0.12;
const MUZZLE_RING_LENGTH = 0.06;
const BARREL_TUBE_END = BARREL_LENGTH - MUZZLE_RING_LENGTH / 2;
const BARREL_TUBE_LENGTH = BARREL_TUBE_END + BARREL_TUCK;
const BARREL_TAPER = 0.015 / 0.32;

// Source parts, built once and merged below.
const plinthGeometry = new CylinderGeometry(0.4, 0.44, 0.18, 8).translate(0, 0.09, 0);
const COLUMN_BOTTOM = 0.18;
const COLUMN_HEIGHT = 0.56;
const COLUMN_RADIUS_TOP = 0.2;
const COLUMN_RADIUS_BOTTOM = 0.27;
const columnGeometry = new CylinderGeometry(COLUMN_RADIUS_TOP, COLUMN_RADIUS_BOTTOM, COLUMN_HEIGHT, 6).translate(
  0,
  COLUMN_BOTTOM + COLUMN_HEIGHT / 2,
  0,
);
const collarGeometry = new CylinderGeometry(0.25, 0.25, 0.06, 8).translate(0, 0.77, 0);
const spikeGeometry = new ConeGeometry(0.05, 0.12, 4).translate(0, 0.86, 0);
const HOUSING_TOP = MUZZLE_Y + 0.13;
const housingGeometry = new BoxGeometry(0.42, 0.26, 0.38).translate(-0.04, MUZZLE_Y, 0);
const barrelTubeGeometry = new CylinderGeometry(0.07, 0.07 + BARREL_TAPER * BARREL_TUBE_LENGTH, BARREL_TUBE_LENGTH, 6)
  .rotateZ(-Math.PI / 2)
  .translate((BARREL_TUBE_END - BARREL_TUCK) / 2, 0, 0);
const muzzleGeometry = new CylinderGeometry(0.105, 0.105, MUZZLE_RING_LENGTH, 6)
  .rotateZ(-Math.PI / 2)
  .translate(BARREL_LENGTH - MUZZLE_RING_LENGTH / 2, 0, 0);
const finGeometry = new BoxGeometry(0.16, 0.14, 0.04).translate(-0.27, MUZZLE_Y + 0.04, 0);
const coreGeometry = new OctahedronGeometry(0.1).scale(1, 1.6, 1).translate(-0.04, MUZZLE_Y + 0.29, 0);
const leftFin = new Matrix4().makeTranslation(0, 0, -0.12);
const rightFin = new Matrix4().makeTranslation(0, 0, 0.12);

// Tier 2 (#610): the same plinth-column-head stack, heavier below the head and taller above it. The head's pivot and
// the barrel stay where tier 1 has them, since they are the sim's shot geometry; the height is a crown on the housing.
const plinthFootGeometry = new CylinderGeometry(0.45, 0.48, 0.1, 8).translate(0, 0.05, 0);
const plinthStepGeometry = new CylinderGeometry(0.37, 0.41, 0.12, 8).translate(0, 0.16, 0);
const thickCollarGeometry = new CylinderGeometry(0.29, 0.29, 0.07, 8).translate(0, 0.765, 0);
const collarBandGeometry = new CylinderGeometry(0.27, 0.27, 0.04, 8).translate(0, 0.71, 0);
const housingBandGeometry = new BoxGeometry(0.43, 0.05, 0.39).translate(-0.04, MUZZLE_Y - 0.02, 0);
// The crown (#632): zoomed out, tier 1's top is one small diamond and a thin mast vanishes, so tier 2 gets a top as wide
// as its column: a chunky pedestal, a brass ring and four dark prongs splaying out round a raised core. Dark, so they
// stand out from grass and road without colour. Pods on the housing's flanks widen the head as well.
const CROWN_X = -0.04;
const PEDESTAL_HEIGHT = 0.2;
const pedestalGeometry = new CylinderGeometry(0.11, 0.14, PEDESTAL_HEIGHT, 6).translate(
  CROWN_X,
  HOUSING_TOP + PEDESTAL_HEIGHT / 2,
  0,
);
const RING_BOTTOM = HOUSING_TOP + PEDESTAL_HEIGHT - 0.01;
const RING_HEIGHT = 0.08;
const crownRingGeometry = new CylinderGeometry(0.25, 0.17, RING_HEIGHT, 8).translate(
  CROWN_X,
  RING_BOTTOM + RING_HEIGHT / 2,
  0,
);
const PRONG_LENGTH = 0.52;
const PRONG_LEAN = 0.45;
const PRONG_RADIUS = 0.19;
// Base on the origin, pointing up; `prongAt` leans it out and stands it on the ring.
const prongGeometry = new ConeGeometry(0.085, PRONG_LENGTH, 4).translate(0, PRONG_LENGTH / 2, 0);
// Off the barrel's line, at the diagonals, so no prong hides it or meets it when pitched.
const PRONG_ANGLES = [Math.PI / 4, (3 * Math.PI) / 4, (5 * Math.PI) / 4, (7 * Math.PI) / 4] as const;
function prongAt(angle: number): Matrix4 {
  const place = new Matrix4().makeTranslation(
    CROWN_X + PRONG_RADIUS * Math.cos(angle),
    RING_BOTTOM + RING_HEIGHT - 0.02,
    -PRONG_RADIUS * Math.sin(angle),
  );
  return place.multiply(new Matrix4().makeRotationY(angle)).multiply(new Matrix4().makeRotationZ(-PRONG_LEAN));
}
// Raised clear of the ring, so the prongs frame it and its tip is the model's top.
const bigCoreGeometry = new OctahedronGeometry(0.16)
  .scale(1, 1.7, 1)
  .translate(CROWN_X, RING_BOTTOM + RING_HEIGHT + 0.2, 0);
const podGeometry = new CylinderGeometry(0.085, 0.085, 0.3, 6).rotateZ(Math.PI / 2).translate(-0.06, MUZZLE_Y + 0.02, 0);
const leftPod = new Matrix4().makeTranslation(0, 0, -0.27);
const rightPod = new Matrix4().makeTranslation(0, 0, 0.27);

/** A brass band hugging the tapered column at height `y`, with the column's six sides so it wraps flush. */
function columnBand(y: number): BufferGeometry {
  const radius = COLUMN_RADIUS_BOTTOM - ((COLUMN_RADIUS_BOTTOM - COLUMN_RADIUS_TOP) * (y - COLUMN_BOTTOM)) / COLUMN_HEIGHT;
  return new CylinderGeometry(radius + 0.025, radius + 0.025, 0.05, 6).translate(0, y, 0);
}

// One merged geometry per moving part, shared by every tower of a tier.
const barrelGeometry = mergeParts([
  { geometry: barrelTubeGeometry, color: PALETTE.towerDark, finish: FINISHES.metal },
  { geometry: muzzleGeometry, color: PALETTE.towerSteel, finish: FINISHES.metal },
]);
const tier1 = {
  base: mergeParts([
    { geometry: plinthGeometry, color: PALETTE.towerStone, finish: FINISHES.flat },
    { geometry: columnGeometry, color: PALETTE.towerSteel, finish: FINISHES.metal },
    { geometry: collarGeometry, color: PALETTE.towerDark, finish: FINISHES.metal },
    { geometry: spikeGeometry, color: PALETTE.towerDark, finish: FINISHES.metal },
  ]),
  head: mergeParts([
    { geometry: housingGeometry, color: PALETTE.towerSteel, finish: FINISHES.metal },
    { geometry: finGeometry, color: PALETTE.towerDark, finish: FINISHES.metal, matrix: leftFin },
    { geometry: finGeometry, color: PALETTE.towerDark, finish: FINISHES.metal, matrix: rightFin },
    { geometry: coreGeometry, color: PALETTE.energy, finish: FINISHES.unlit },
  ]),
};
const tier2 = {
  base: mergeParts([
    { geometry: plinthFootGeometry, color: PALETTE.towerStone, finish: FINISHES.flat },
    { geometry: plinthStepGeometry, color: PALETTE.towerStone, finish: FINISHES.flat },
    { geometry: columnGeometry, color: PALETTE.towerSteel, finish: FINISHES.metal },
    { geometry: columnBand(0.32), color: PALETTE.towerBrass, finish: FINISHES.metal },
    { geometry: columnBand(0.56), color: PALETTE.towerBrass, finish: FINISHES.metal },
    { geometry: collarBandGeometry, color: PALETTE.towerBrass, finish: FINISHES.metal },
    { geometry: thickCollarGeometry, color: PALETTE.towerDark, finish: FINISHES.metal },
    { geometry: spikeGeometry, color: PALETTE.towerDark, finish: FINISHES.metal },
  ]),
  head: mergeParts([
    { geometry: housingGeometry, color: PALETTE.towerSteel, finish: FINISHES.metal },
    { geometry: housingBandGeometry, color: PALETTE.towerBrass, finish: FINISHES.metal },
    { geometry: finGeometry, color: PALETTE.towerDark, finish: FINISHES.metal, matrix: leftFin },
    { geometry: finGeometry, color: PALETTE.towerDark, finish: FINISHES.metal, matrix: rightFin },
    { geometry: podGeometry, color: PALETTE.towerDark, finish: FINISHES.metal, matrix: leftPod },
    { geometry: podGeometry, color: PALETTE.towerDark, finish: FINISHES.metal, matrix: rightPod },
    { geometry: pedestalGeometry, color: PALETTE.towerDark, finish: FINISHES.metal },
    { geometry: crownRingGeometry, color: PALETTE.towerBrass, finish: FINISHES.metal },
    ...PRONG_ANGLES.map((angle) => ({
      geometry: prongGeometry,
      color: PALETTE.towerDark,
      finish: FINISHES.metal,
      matrix: prongAt(angle),
    })),
    { geometry: bigCoreGeometry, color: PALETTE.energy, finish: FINISHES.unlit },
  ]),
};

function part(geometry: BufferGeometry): Mesh {
  const mesh = new Mesh(geometry, MATERIALS.towerParts);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

/**
 * `tower.basic`: octagonal stone plinth, steel column and turret head; ~0.88 tiles wide, ~1.4 tall to the core's tip.
 * Front (+x) reads from the barrel; tail fins mark the back, a glowing core sits on top. Three merged, vertex-coloured
 * meshes, one per moving part: three draw calls, each casting a shadow.
 *
 * Named parts:
 * - `base`: mesh of the plinth, column, collar and spike.
 * - `head`: mesh of the turret (housing, fins, core), parent of `barrel`. Rotate around y to aim; pivots on the tower's axis.
 * - `barrel`: mesh of the barrel and muzzle ring, child of `head`. Set `rotation.z` to pitch it, positive nose up, 0 level;
 *   pivots at `BARREL_PIVOT_OFFSET` forward on the head's axis, at `MUZZLE_HEIGHT`. Clear of the housing from −10° to +30°.
 */
export function createTower(): Group {
  return assembleTower('tower.basic', { ...tier1, barrel: barrelGeometry });
}

/**
 * `tower.basic.2`: `tower.basic` upgraded; ~0.97 tiles wide, ~1.82 tall. A two-step plinth, brass bands on the column,
 * a thicker collar with a brass rim, a brass band round the housing and pods on its flanks. A crown rises from the
 * housing: a pedestal, a brass ring and four dark prongs splaying out round a larger, raised core. Zoomed out it reads
 * as a broad forked top against tier 1's lone diamond, even in greyscale (#632). The crown is part of `head`, so it
 * turns with the aim. Same named parts, same three draw calls.
 *
 * The `head` pivot and `barrel` are `tower.basic`'s exactly: the barrel is the sim's shot geometry, so every tier
 * fires from the same muzzle.
 */
export function createTowerTier2(): Group {
  return assembleTower('tower.basic.2', { ...tier2, barrel: barrelGeometry });
}

/** One merged geometry per moving part. `barrel` is built in pivot space, its tip at `BARREL_LENGTH` on +x. */
export interface TowerGeometries {
  readonly base: BufferGeometry;
  readonly head: BufferGeometry;
  readonly barrel: BufferGeometry;
}

/**
 * Stands `geometries` up as a tower: `base`, `head` at `HEAD_BASE` and `barrel` at its pivot. Every tower model goes
 * through here, so none can move the shot geometry.
 */
export function assembleTower(name: string, geometries: TowerGeometries): Group {
  const tower = new Group();
  tower.name = name;
  const base = part(geometries.base);
  base.name = 'base';

  const head = part(geometries.head);
  head.name = 'head';
  head.position.y = HEAD_BASE;
  const barrel = part(geometries.barrel);
  barrel.name = 'barrel';
  barrel.position.set(BARREL_PIVOT_OFFSET, MUZZLE_Y, 0);

  head.add(barrel);
  tower.add(base, head);
  return tower;
}

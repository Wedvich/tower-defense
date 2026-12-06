import { BoxGeometry, ConeGeometry, CylinderGeometry, Group, Matrix4, Mesh, OctahedronGeometry, type BufferGeometry } from 'three';
import { BARREL_LENGTH, BARREL_PIVOT_OFFSET, MUZZLE_HEIGHT } from '../../sim/index.ts';
import { mergeParts } from './merge.ts';
import { FINISHES, MATERIALS, PALETTE } from './palette.ts';

// The barrel's shape is the sim's shot geometry (sim/config.ts): the sim fires along it, so the model draws the same numbers.

/** Pivot of the `head` group; head parts are placed relative to it. */
const HEAD_BASE = 0.8;
const MUZZLE_Y = MUZZLE_HEIGHT - HEAD_BASE;

// Barrel parts are built in pivot space. The barrel runs 0.12 back into the housing, with its taper continued, so its
// back end stays hidden when pitched; at pitch 0 the visible part is unchanged.
const BARREL_TUCK = 0.12;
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
// the barrel stay where tier 1 has them, since they are the sim's shot geometry; the height is a mast on the housing.
const plinthFootGeometry = new CylinderGeometry(0.45, 0.48, 0.1, 8).translate(0, 0.05, 0);
const plinthStepGeometry = new CylinderGeometry(0.37, 0.41, 0.12, 8).translate(0, 0.16, 0);
const thickCollarGeometry = new CylinderGeometry(0.29, 0.29, 0.07, 8).translate(0, 0.765, 0);
const collarBandGeometry = new CylinderGeometry(0.27, 0.27, 0.04, 8).translate(0, 0.71, 0);
const housingBandGeometry = new BoxGeometry(0.43, 0.05, 0.39).translate(-0.04, MUZZLE_Y - 0.02, 0);
const MAST_HEIGHT = 0.24;
const mastGeometry = new CylinderGeometry(0.06, 0.075, MAST_HEIGHT, 6).translate(-0.04, HOUSING_TOP + MAST_HEIGHT / 2, 0);
const CRADLE_BOTTOM = HOUSING_TOP + MAST_HEIGHT - 0.02;
const CRADLE_HEIGHT = 0.08;
const cradleGeometry = new CylinderGeometry(0.13, 0.05, CRADLE_HEIGHT, 6).translate(
  -0.04,
  CRADLE_BOTTOM + CRADLE_HEIGHT / 2,
  0,
);
// Sits in the cradle with its lower tip hidden, as tier 1's sits on the housing.
const bigCoreGeometry = new OctahedronGeometry(0.14)
  .scale(1, 1.6, 1)
  .translate(-0.04, CRADLE_BOTTOM + CRADLE_HEIGHT + 0.14, 0);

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
    { geometry: mastGeometry, color: PALETTE.towerDark, finish: FINISHES.metal },
    { geometry: cradleGeometry, color: PALETTE.towerBrass, finish: FINISHES.metal },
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
  return assemble('tower.basic', tier1);
}

/**
 * `tower.basic.2`: `tower.basic` upgraded; ~0.96 tiles wide, ~1.75 tall. A two-step plinth, brass bands on the column,
 * a thicker collar with a brass rim, and a brass band round the housing. A mast rises from the housing and lifts a
 * larger core in a brass cradle, so the extra height turns with the aim. Same named parts, same three draw calls.
 *
 * The `head` pivot and `barrel` are `tower.basic`'s exactly: the barrel is the sim's shot geometry, so every tier
 * fires from the same muzzle.
 */
export function createTowerTier2(): Group {
  return assemble('tower.basic.2', tier2);
}

function assemble(name: string, geometries: { readonly base: BufferGeometry; readonly head: BufferGeometry }): Group {
  const tower = new Group();
  tower.name = name;
  const base = part(geometries.base);
  base.name = 'base';

  const head = part(geometries.head);
  head.name = 'head';
  head.position.y = HEAD_BASE;
  const barrel = part(barrelGeometry);
  barrel.name = 'barrel';
  barrel.position.set(BARREL_PIVOT_OFFSET, MUZZLE_Y, 0);

  head.add(barrel);
  tower.add(base, head);
  return tower;
}

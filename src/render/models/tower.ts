import { BoxGeometry, ConeGeometry, CylinderGeometry, Group, Matrix4, Mesh, OctahedronGeometry, type BufferGeometry } from 'three';
import { mergeParts } from './merge.ts';
import { FINISHES, MATERIALS, PALETTE } from './palette.ts';

/** Height of the barrel's axis above the ground; `projectile.bolt` flies at this height so it leaves the muzzle. */
export const MUZZLE_HEIGHT = 0.95;

/**
 * Tiles from the tower's vertical axis forward (head +x) to the `barrel` pivot: on the barrel's axis, at `MUZZLE_HEIGHT`,
 * where the barrel leaves the housing's front face.
 */
export const BARREL_PIVOT_OFFSET = 0.17;

/** Tiles from the `barrel` pivot along the barrel's axis to the muzzle tip. */
export const BARREL_LENGTH = 0.325;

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
const columnGeometry = new CylinderGeometry(0.2, 0.27, 0.56, 6).translate(0, 0.46, 0);
const collarGeometry = new CylinderGeometry(0.25, 0.25, 0.06, 8).translate(0, 0.77, 0);
const spikeGeometry = new ConeGeometry(0.05, 0.12, 4).translate(0, 0.86, 0);
const housingGeometry = new BoxGeometry(0.42, 0.26, 0.38).translate(-0.04, MUZZLE_Y, 0);
const barrelTubeGeometry = new CylinderGeometry(0.07, 0.07 + BARREL_TAPER * BARREL_TUBE_LENGTH, BARREL_TUBE_LENGTH, 6)
  .rotateZ(-Math.PI / 2)
  .translate((BARREL_TUBE_END - BARREL_TUCK) / 2, 0, 0);
const muzzleGeometry = new CylinderGeometry(0.105, 0.105, MUZZLE_RING_LENGTH, 6)
  .rotateZ(-Math.PI / 2)
  .translate(BARREL_LENGTH - MUZZLE_RING_LENGTH / 2, 0, 0);
const finGeometry = new BoxGeometry(0.16, 0.14, 0.04).translate(-0.27, MUZZLE_Y + 0.04, 0);
const coreGeometry = new OctahedronGeometry(0.1).scale(1, 1.6, 1).translate(-0.04, MUZZLE_Y + 0.29, 0);

// One merged geometry per moving part, shared by every tower.
const baseGeometry = mergeParts([
  { geometry: plinthGeometry, color: PALETTE.towerStone, finish: FINISHES.flat },
  { geometry: columnGeometry, color: PALETTE.towerSteel, finish: FINISHES.metal },
  { geometry: collarGeometry, color: PALETTE.towerDark, finish: FINISHES.metal },
  { geometry: spikeGeometry, color: PALETTE.towerDark, finish: FINISHES.metal },
]);
const headGeometry = mergeParts([
  { geometry: housingGeometry, color: PALETTE.towerSteel, finish: FINISHES.metal },
  { geometry: finGeometry, color: PALETTE.towerDark, finish: FINISHES.metal, matrix: new Matrix4().makeTranslation(0, 0, -0.12) },
  { geometry: finGeometry, color: PALETTE.towerDark, finish: FINISHES.metal, matrix: new Matrix4().makeTranslation(0, 0, 0.12) },
  { geometry: coreGeometry, color: PALETTE.energy, finish: FINISHES.unlit },
]);
const barrelGeometry = mergeParts([
  { geometry: barrelTubeGeometry, color: PALETTE.towerDark, finish: FINISHES.metal },
  { geometry: muzzleGeometry, color: PALETTE.towerSteel, finish: FINISHES.metal },
]);

function part(geometry: BufferGeometry): Mesh {
  const mesh = new Mesh(geometry, MATERIALS.towerParts);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

/**
 * `tower.basic`: octagonal stone plinth, steel column and turret head; ~0.88 tiles wide, ~1.25 tall.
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
  const tower = new Group();
  tower.name = 'tower.basic';
  const base = part(baseGeometry);
  base.name = 'base';

  const head = part(headGeometry);
  head.name = 'head';
  head.position.y = HEAD_BASE;
  const barrel = part(barrelGeometry);
  barrel.name = 'barrel';
  barrel.position.set(BARREL_PIVOT_OFFSET, MUZZLE_Y, 0);

  head.add(barrel);
  tower.add(base, head);
  return tower;
}

import { BoxGeometry, ConeGeometry, CylinderGeometry, Matrix4, Mesh, OctahedronGeometry } from 'three';
import { mergeParts, type Part } from './merge.ts';
import { FINISHES, MATERIALS, PALETTE } from './palette.ts';

const LEG_FOOT_RADIUS = 0.39;
const LEG_TOP_RADIUS = 0.17;
const LEG_TOP = 0.42;
const LEG_LENGTH = Math.hypot(LEG_FOOT_RADIUS - LEG_TOP_RADIUS, LEG_TOP);
// Lifts the leaning box so its low corner stays in the foot pad instead of dipping below the ground.
const LEG_LIFT = 0.03;
const LEG_LEAN = Math.atan2(LEG_FOOT_RADIUS - LEG_TOP_RADIUS, LEG_TOP);

const HOUSING_BOTTOM = 0.3;
const HOUSING_TOP = 0.6;
const CROWN_LENGTH = 0.3;
const CROWN_SPLAY = 0.3;
const CRYSTAL_Y = 0.84;

// Legs at 0°, 120° and 240° around y, starting at +x: one points forward. Prongs sit between them.
const LEG_ANGLES = [0, 1, 2].map((i) => (i * 2 * Math.PI) / 3);
const PRONG_ANGLES = LEG_ANGLES.map((angle) => angle + Math.PI / 3);

// Source parts, built along +x and turned into place below.
const legGeometry = new BoxGeometry(0.1, LEG_LENGTH, 0.12)
  .rotateZ(LEG_LEAN)
  .translate((LEG_FOOT_RADIUS + LEG_TOP_RADIUS) / 2, LEG_TOP / 2 + LEG_LIFT, 0);
const footGeometry = new BoxGeometry(0.15, 0.05, 0.15).translate(LEG_FOOT_RADIUS, 0.025, 0);
// A glowing gold stream from the deposit up into the housing: the mine draws ore by itself.
const shaftGeometry = new CylinderGeometry(0.05, 0.05, HOUSING_BOTTOM, 6).translate(0, HOUSING_BOTTOM / 2, 0);
const housingGeometry = new CylinderGeometry(0.2, 0.25, HOUSING_TOP - HOUSING_BOTTOM, 6).translate(
  0,
  (HOUSING_BOTTOM + HOUSING_TOP) / 2,
  0,
);
const collarGeometry = new CylinderGeometry(0.22, 0.22, 0.05, 6).translate(0, HOUSING_TOP + 0.02, 0);
const seamGeometry = new BoxGeometry(0.03, 0.2, 0.06).translate(0.23, (HOUSING_BOTTOM + HOUSING_TOP) / 2, 0);
const prongGeometry = new BoxGeometry(0.06, CROWN_LENGTH, 0.08)
  .translate(0, CROWN_LENGTH / 2, 0)
  .rotateZ(-CROWN_SPLAY)
  .translate(0.15, HOUSING_TOP, 0);
const tipGeometry = new ConeGeometry(0.045, 0.1, 4)
  .translate(0, CROWN_LENGTH + 0.05, 0)
  .rotateZ(-CROWN_SPLAY)
  .translate(0.15, HOUSING_TOP, 0);
const dishGeometry = new CylinderGeometry(0.13, 0.08, 0.05, 6).translate(0, HOUSING_TOP + 0.07, 0);
const crystalGeometry = new OctahedronGeometry(0.14).scale(1, 1.6, 1).translate(0, CRYSTAL_Y, 0);

function around(angles: readonly number[], part: Omit<Part, 'matrix'>): Part[] {
  return angles.map((angle) => ({ ...part, matrix: new Matrix4().makeRotationY(angle) }));
}

const mineGeometry = mergeParts([
  { geometry: shaftGeometry, color: PALETTE.gold, finish: FINISHES.unlit },
  ...around(LEG_ANGLES, { geometry: legGeometry, color: PALETTE.towerSteel, finish: FINISHES.metal }),
  ...around(LEG_ANGLES, { geometry: footGeometry, color: PALETTE.towerDark, finish: FINISHES.metal }),
  { geometry: housingGeometry, color: PALETTE.towerStone, finish: FINISHES.flat },
  ...around(LEG_ANGLES, { geometry: seamGeometry, color: PALETTE.gold, finish: FINISHES.unlit }),
  { geometry: collarGeometry, color: PALETTE.towerDark, finish: FINISHES.metal },
  { geometry: dishGeometry, color: PALETTE.towerDark, finish: FINISHES.metal },
  ...around(PRONG_ANGLES, { geometry: prongGeometry, color: PALETTE.towerSteel, finish: FINISHES.metal }),
  ...around(PRONG_ANGLES, { geometry: tipGeometry, color: PALETTE.towerDark, finish: FINISHES.metal }),
  { geometry: crystalGeometry, color: PALETTE.gold, finish: FINISHES.unlit },
]);

/**
 * `mine.gold`: a freestanding extractor on a steel tripod that straddles the deposit, a gold stream rising from the ore into a
 * stone housing with glowing seams, and a crown of prongs holding a gold crystal; ~0.95 tiles wide, ~1.05 tall (the tower is ~1.25). No workers,
 * no doors: it reads as a machine. Its legs leave the deposit's edge nuggets showing (deposit.ts). The front leg points
 * +x, though the model is three-way symmetric. One merged, vertex-coloured mesh with no named parts, sharing the
 * towers' material: one draw call, casting and receiving shadows.
 */
export function createMine(): Mesh {
  const mine = new Mesh(mineGeometry, MATERIALS.towerParts);
  mine.name = 'mine.gold';
  mine.castShadow = true;
  mine.receiveShadow = true;
  return mine;
}

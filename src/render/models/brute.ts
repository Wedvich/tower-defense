import {
  BoxGeometry,
  ConeGeometry,
  CylinderGeometry,
  Euler,
  Matrix4,
  Mesh,
  Object3D,
  Quaternion,
  SphereGeometry,
  Vector3,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Part } from './merge.ts';
import { MATERIALS, PALETTE } from './palette.ts';
import { buildWalkerGeometry, gaitPose, instancedWalker, poseWalker, type Gait, type WalkPose } from './walk.ts';

/**
 * Tiles walked in one walk cycle. Longer than `GRUNT_STRIDE`, so at the same speed the brute takes fewer, heavier
 * steps (~2.7 a second at 1.5 tiles/s). A foot swings ±stride/4: that's what keeps the footprint inside 0.9 tiles.
 */
export const BRUTE_STRIDE = 1.1;
/**
 * Waddle 4°, smaller than the grunt's 6°: a heavier, steadier body. Hips at the top of the legs, by the belt. At full
 * lean the outer arm reaches ~0.48 tiles off centre: past the 0.9-tile footprint, still on the 1-tile path.
 */
const GAIT: Gait = { stride: BRUTE_STRIDE, footLift: 0.1, bodyBob: 0.03, waddle: 4, hipHeight: 0.3 };

/** The brute's pose at `phase` cycles: `gaitPose` with the brute's gait. */
export function bruteWalkPose(phase: number): WalkPose {
  return gaitPose(GAIT, phase);
}

function at(x: number, y: number, z: number, rotation = new Euler(), scale = new Vector3(1, 1, 1)): Matrix4 {
  return new Matrix4().compose(new Vector3(x, y, z), new Quaternion().setFromEuler(rotation), scale);
}

// Built once; every brute shares the merged geometry. A short thick leg and its hoof move as one foot.
const footGeometry = mergeGeometries([
  new BoxGeometry(0.24, 0.09, 0.16).translate(0.03, 0.045, 0),
  new CylinderGeometry(0.085, 0.1, 0.24, 6).translate(0, 0.18, 0),
]);
// Low-poly sphere squashed a touch: the belly. Its bulk spans HIT_HEIGHT (0.6), so bolts land in it.
const bellyGeometry = new SphereGeometry(0.36, 8, 6);
const beltGeometry = new CylinderGeometry(0.3, 0.27, 0.08, 8);
const humpGeometry = new SphereGeometry(0.22, 7, 5);
const headGeometry = new BoxGeometry(0.24, 0.2, 0.26);
const jawGeometry = new BoxGeometry(0.12, 0.08, 0.26);
const eyeGeometry = new BoxGeometry(0.03, 0.05, 0.05);
const tuskGeometry = new ConeGeometry(0.03, 0.11, 4);
const hornGeometry = new ConeGeometry(0.06, 0.24, 4);
const armGeometry = new CylinderGeometry(0.085, 0.07, 0.34, 6);
const fistGeometry = new BoxGeometry(0.13, 0.12, 0.12);
/** Height of `healthBarAnchor`: a little above the horn tips (~1.2), so a centred bar clears the head. */
const HEALTH_BAR_ANCHOR_HEIGHT = 1.38;

const FOOT_Z = 0.15;
const ARM_Z = 0.34;
const feet = [
  { geometry: footGeometry, color: PALETTE.bruteDark, matrix: at(0, 0, -FOOT_Z) },
  { geometry: footGeometry, color: PALETTE.bruteDark, matrix: at(0, 0, FOOT_Z) },
] as const;
const body: readonly Part[] = [
  { geometry: bellyGeometry, color: PALETTE.bruteSkin, matrix: at(0.03, 0.5, 0, new Euler(), new Vector3(1.08, 0.98, 1.06)) },
  { geometry: beltGeometry, color: PALETTE.bruteDark, matrix: at(0, 0.3, 0) },
  { geometry: humpGeometry, color: PALETTE.bruteSkin, matrix: at(-0.07, 0.82, 0) },
  { geometry: headGeometry, color: PALETTE.bruteSkin, matrix: at(0.18, 0.93, 0) },
  { geometry: jawGeometry, color: PALETTE.bruteDark, matrix: at(0.27, 0.85, 0) },
  { geometry: eyeGeometry, color: PALETTE.eye, matrix: at(0.3, 0.97, -0.065) },
  { geometry: eyeGeometry, color: PALETTE.eye, matrix: at(0.3, 0.97, 0.065) },
  { geometry: tuskGeometry, color: PALETTE.bruteTusk, matrix: at(0.31, 0.92, -0.09, new Euler(0, 0, -0.2)) },
  { geometry: tuskGeometry, color: PALETTE.bruteTusk, matrix: at(0.31, 0.92, 0.09, new Euler(0, 0, -0.2)) },
  { geometry: hornGeometry, color: PALETTE.bruteDark, matrix: at(0.12, 1.07, -0.13, new Euler(-0.55, 0, -0.35)) },
  { geometry: hornGeometry, color: PALETTE.bruteDark, matrix: at(0.12, 1.07, 0.13, new Euler(0.55, 0, -0.35)) },
  { geometry: armGeometry, color: PALETTE.bruteSkin, matrix: at(0.03, 0.62, -ARM_Z, new Euler(-0.12, 0, 0.1)) },
  { geometry: armGeometry, color: PALETTE.bruteSkin, matrix: at(0.03, 0.62, ARM_Z, new Euler(0.12, 0, 0.1)) },
  { geometry: fistGeometry, color: PALETTE.bruteDark, matrix: at(0.06, 0.42, -ARM_Z - 0.01) },
  { geometry: fistGeometry, color: PALETTE.bruteDark, matrix: at(0.06, 0.42, ARM_Z + 0.01) },
];

const bruteGeometry = buildWalkerGeometry(GAIT, feet[0], feet[1], body);

/** `instanced('enemy.brute')`: see `instancedWalker`. */
export const BRUTE_PARTS = instancedWalker(bruteGeometry);

/**
 * `enemy.brute`: fat purple ogre, ~0.7 tiles wide, ~1.2 tall (1.4× the grunt). Big round belly, hunched shoulders,
 * small horned head with tusks, short thick legs and heavy fists. One merged, vertex-coloured mesh: one draw call.
 * Front (+x) reads from the face, jaw and tusks. The legs walk and the body waddles with `setBruteWalkPhase`;
 * they move in the vertex shader (morph targets), so shadows and every look follow them.
 *
 * Named parts:
 * - `healthBarAnchor`: empty node where the centre of the enemy's `indicator.healthbar` goes. Every enemy model has one.
 */
export function createBrute(): Mesh {
  const brute = new Mesh(bruteGeometry, MATERIALS.flatParts);
  brute.name = 'enemy.brute';
  brute.castShadow = true;
  setBruteWalkPhase(brute, 0);

  const healthBarAnchor = new Object3D();
  healthBarAnchor.name = 'healthBarAnchor';
  healthBarAnchor.position.y = HEALTH_BAR_ANCHOR_HEIGHT;
  brute.add(healthBarAnchor);
  return brute;
}

/**
 * Poses a brute from `createBrute` at `phase` cycles (see `bruteWalkPose`); drive it with `distance / BRUTE_STRIDE`.
 * Cheap enough to call every frame: it builds nothing.
 */
export function setBruteWalkPhase(brute: Object3D, phase: number): void {
  poseWalker(brute, 'enemy.brute', GAIT, phase);
}

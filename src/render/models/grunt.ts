import {
  BoxGeometry,
  ConeGeometry,
  CylinderGeometry,
  Euler,
  Matrix4,
  Mesh,
  Object3D,
  Quaternion,
  Vector3,
} from 'three';
import type { Part } from './merge.ts';
import { MATERIALS, PALETTE } from './palette.ts';
import { buildWalkerGeometry, gaitPose, instancedWalker, poseWalker, type Gait, type WalkPose } from './walk.ts';

/**
 * Tiles walked in one walk cycle (one left and one right step). At `ENEMY_SPEED` 1.5 tiles/s that's ~1.9 cycles, ~3.75
 * steps, a second. Shorter strides keep the feet hidden under the body from the iso camera.
 */
export const GRUNT_STRIDE = 0.8;
/** Waddle 6° (Martin, #184): reads at gameplay zoom without rocking a crowd. The hips sit on top of the feet. */
const GAIT: Gait = { stride: GRUNT_STRIDE, footLift: 0.08, bodyBob: 0.015, waddle: 6, hipHeight: 0.12 };

export type { FootPose, WalkPose } from './walk.ts';

/** The grunt's pose at `phase` cycles: `gaitPose` with the grunt's gait. */
export function walkPose(phase: number): WalkPose {
  return gaitPose(GAIT, phase);
}

// Built once; every grunt shares the merged geometry.
const bodyGeometry = new CylinderGeometry(0.2, 0.27, 0.36, 6).translate(0, 0.28, 0);
const headGeometry = new BoxGeometry(0.3, 0.22, 0.3).translate(0.03, 0.56, 0);
const snoutGeometry = new ConeGeometry(0.08, 0.16, 4).rotateZ(-Math.PI / 2).translate(0.24, 0.54, 0);
const eyeGeometry = new BoxGeometry(0.03, 0.06, 0.06);
const hornGeometry = new ConeGeometry(0.05, 0.2, 4);
const footGeometry = new BoxGeometry(0.2, 0.1, 0.11).translate(0.03, 0.05, 0);
/** Height of `healthBarAnchor`: a little above the horn tips (~0.84), so a centred bar clears the head. */
const HEALTH_BAR_ANCHOR_HEIGHT = 1.02;

const feet = [
  { geometry: footGeometry, color: PALETTE.enemyDark, matrix: at(0, 0, -0.13) },
  { geometry: footGeometry, color: PALETTE.enemyDark, matrix: at(0, 0, 0.13) },
] as const;
const body: readonly Part[] = [
  { geometry: bodyGeometry, color: PALETTE.enemySkin },
  { geometry: headGeometry, color: PALETTE.enemySkin },
  { geometry: snoutGeometry, color: PALETTE.enemyAccent },
  { geometry: eyeGeometry, color: PALETTE.eye, matrix: at(0.185, 0.61, -0.075) },
  { geometry: eyeGeometry, color: PALETTE.eye, matrix: at(0.185, 0.61, 0.075) },
  { geometry: hornGeometry, color: PALETTE.enemyAccent, matrix: at(0, 0.74, -0.1, new Euler(-0.35, 0, -0.6)) },
  { geometry: hornGeometry, color: PALETTE.enemyAccent, matrix: at(0, 0.74, 0.1, new Euler(0.35, 0, -0.6)) },
];

const gruntGeometry = buildWalkerGeometry(GAIT, feet[0], feet[1], body);

/** `instanced('enemy.grunt')`: see `instancedWalker`. */
export const GRUNT_PARTS = instancedWalker(gruntGeometry);

function at(x: number, y: number, z: number, rotation = new Euler()): Matrix4 {
  return new Matrix4().compose(new Vector3(x, y, z), new Quaternion().setFromEuler(rotation), new Vector3(1, 1, 1));
}

/**
 * `enemy.grunt`: squat warm-red brute, ~0.6 tiles wide, ~0.8 tall. One merged, vertex-coloured mesh: one draw call.
 * Front (+x) reads from the yellow snout, eyes and forward-swept horns. The feet walk and the body waddles with
 * `setWalkPhase`; they move in the vertex shader (morph targets), so shadows and every look follow them.
 *
 * Named parts:
 * - `healthBarAnchor`: empty node where the centre of the enemy's `indicator.healthbar` goes. Every enemy model has one.
 */
export function createGrunt(): Mesh {
  const grunt = new Mesh(gruntGeometry, MATERIALS.flatParts);
  grunt.name = 'enemy.grunt';
  grunt.castShadow = true;
  setWalkPhase(grunt, 0);

  const healthBarAnchor = new Object3D();
  healthBarAnchor.name = 'healthBarAnchor';
  healthBarAnchor.position.y = HEALTH_BAR_ANCHOR_HEIGHT;
  grunt.add(healthBarAnchor);
  return grunt;
}

/**
 * Poses a grunt from `createGrunt` at `phase` cycles (see `walkPose`); drive it with `distance / GRUNT_STRIDE`.
 * Cheap enough to call every frame: it builds nothing.
 */
export function setWalkPhase(grunt: Object3D, phase: number): void {
  poseWalker(grunt, 'enemy.grunt', GAIT, phase);
}

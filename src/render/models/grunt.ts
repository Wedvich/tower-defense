import {
  Box3,
  BoxGeometry,
  BufferAttribute,
  ConeGeometry,
  CylinderGeometry,
  Euler,
  Float32BufferAttribute,
  Matrix4,
  Mesh,
  Object3D,
  Quaternion,
  Sphere,
  Vector3,
  type BufferGeometry,
} from 'three';
import { mergeParts, type Part } from './merge.ts';
import { MATERIALS, PALETTE } from './palette.ts';

/**
 * Tiles walked in one walk cycle (one left and one right step). At `ENEMY_SPEED` 1.5 tiles/s that's ~1.9 cycles, ~3.75
 * steps, a second. Shorter strides keep the feet hidden under the body from the iso camera.
 */
export const GRUNT_STRIDE = 0.8;
/** How far a foot rises at the top of its swing, in tiles. */
const FOOT_LIFT = 0.08;
/** How far the body rises mid-step, in tiles; zero while both feet are down. */
const BODY_BOB = 0.015;
/** A foot swings ±this along x around its rest spot: a planted foot covers half a stride per cycle. */
const FOOT_REACH = GRUNT_STRIDE / 4;

export interface FootPose {
  /** Offset along the facing (+x) from the foot's rest spot. */
  readonly x: number;
  /** Height above the ground. */
  readonly y: number;
}

export interface WalkPose {
  readonly left: FootPose;
  readonly right: FootPose;
  /** Body (everything but the feet) raised by this. */
  readonly bob: number;
}

/**
 * The grunt's pose at `phase` cycles; only the fractional part matters. Each foot spends half a cycle planted, sliding
 * back relative to the body at one stride per cycle (so with `phase = distance / GRUNT_STRIDE` it stays put on the
 * ground), and half a cycle swinging forward through the air. The right foot runs half a cycle behind the left.
 * Phase 0 is mid-stride with both feet down: left forward, right back.
 */
export function walkPose(phase: number): WalkPose {
  const cycle = fraction(phase);
  return {
    left: footPose(cycle),
    right: footPose(fraction(cycle + 0.5)),
    bob: BODY_BOB * Math.sin(2 * Math.PI * cycle) ** 2,
  };
}

function fraction(value: number): number {
  return value - Math.floor(value);
}

function footPose(cycle: number): FootPose {
  if (cycle < 0.5) return { x: FOOT_REACH - GRUNT_STRIDE * cycle, y: 0 };
  const swing = (cycle - 0.5) * 2;
  return {
    x: -FOOT_REACH + FOOT_REACH * (1 - Math.cos(Math.PI * swing)),
    y: FOOT_LIFT * Math.sin(Math.PI * swing),
  };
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

/** Morph targets, one per degree of freedom, each a unit move: a target's influence is the offset in tiles. */
const MORPH = { leftX: 0, leftY: 1, rightX: 2, rightY: 3, bob: 4 } as const;
const X = 0;
const Y = 1;
/** Which targets move a vertex, and along which axis, by the part it belongs to. */
const LEFT_FOOT = [[MORPH.leftX, X], [MORPH.leftY, Y]] as const;
const RIGHT_FOOT = [[MORPH.rightX, X], [MORPH.rightY, Y]] as const;
const BODY = [[MORPH.bob, Y]] as const;

function at(x: number, y: number, z: number, rotation = new Euler()): Matrix4 {
  return new Matrix4().compose(new Vector3(x, y, z), new Quaternion().setFromEuler(rotation), new Vector3(1, 1, 1));
}

const feet: readonly Part[] = [
  { geometry: footGeometry, color: PALETTE.enemyDark, matrix: at(0, 0, -0.13) },
  { geometry: footGeometry, color: PALETTE.enemyDark, matrix: at(0, 0, 0.13) },
];
const body: readonly Part[] = [
  { geometry: bodyGeometry, color: PALETTE.enemySkin },
  { geometry: headGeometry, color: PALETTE.enemySkin },
  { geometry: snoutGeometry, color: PALETTE.enemyAccent },
  { geometry: eyeGeometry, color: PALETTE.eye, matrix: at(0.185, 0.61, -0.075) },
  { geometry: eyeGeometry, color: PALETTE.eye, matrix: at(0.185, 0.61, 0.075) },
  { geometry: hornGeometry, color: PALETTE.enemyAccent, matrix: at(0, 0.74, -0.1, new Euler(-0.35, 0, -0.6)) },
  { geometry: hornGeometry, color: PALETTE.enemyAccent, matrix: at(0, 0.74, 0.1, new Euler(0.35, 0, -0.6)) },
];

const gruntGeometry = buildGeometry();

function buildGeometry(): BufferGeometry {
  // Feet first, left then right, so their vertices are the first two runs.
  const geometry = mergeParts([...feet, ...body]);
  const footVertices = footGeometry.getAttribute('position').count;
  const count = geometry.getAttribute('position').count;
  const targets = Object.keys(MORPH).map(() => new Float32Array(count * 3));
  for (let i = 0; i < count; i++) {
    const moves = i < footVertices ? LEFT_FOOT : i < 2 * footVertices ? RIGHT_FOOT : BODY;
    for (const [target, axis] of moves) setComponent(targets, target, i * 3 + axis);
  }
  // Bounds before the morphs, from the extreme poses: three's own would treat each unit target as fully applied.
  geometry.computeBoundingBox();
  const bounds = geometry.boundingBox ?? new Box3();
  const feetBounds = new Box3().setFromBufferAttribute(footPositions(geometry, 2 * footVertices));
  bounds.expandByPoint(feetBounds.min.clone().add(new Vector3(-FOOT_REACH, 0, 0)));
  bounds.expandByPoint(feetBounds.max.clone().add(new Vector3(FOOT_REACH, FOOT_LIFT, 0)));
  bounds.max.y += BODY_BOB;
  geometry.boundingSphere = bounds.getBoundingSphere(new Sphere());

  geometry.morphTargetsRelative = true;
  geometry.morphAttributes.position = targets.map((target) => new Float32BufferAttribute(target, 3));

  return geometry;
}

function footPositions(geometry: BufferGeometry, count: number): BufferAttribute {
  const position = geometry.getAttribute('position');
  const values = Array.from({ length: count * 3 }, (_, i) => position.getComponent(Math.floor(i / 3), i % 3));
  return new BufferAttribute(new Float32Array(values), 3);
}

function setComponent(targets: readonly Float32Array[], target: number, offset: number): void {
  const array = targets[target];
  if (array !== undefined) array[offset] = 1;
}

/**
 * `enemy.grunt`: squat warm-red brute, ~0.6 tiles wide, ~0.8 tall. One merged, vertex-coloured mesh: one draw call.
 * Front (+x) reads from the yellow snout, eyes and forward-swept horns. The feet walk with `setWalkPhase`; they move
 * in the vertex shader (morph targets), so shadows and every look follow them.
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
 * Cheap enough to call every frame: it writes five per-object numbers and builds nothing.
 */
export function setWalkPhase(grunt: Object3D, phase: number): void {
  const influences = grunt instanceof Mesh && grunt.name === 'enemy.grunt' ? grunt.morphTargetInfluences : undefined;
  if (influences === undefined) throw new Error(`${grunt.name || 'object'} is not an enemy.grunt`);
  const pose = walkPose(phase);
  influences[MORPH.leftX] = pose.left.x;
  influences[MORPH.leftY] = pose.left.y;
  influences[MORPH.rightX] = pose.right.x;
  influences[MORPH.rightY] = pose.right.y;
  influences[MORPH.bob] = pose.bob;
}

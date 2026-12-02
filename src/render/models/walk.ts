import { Box3, BufferAttribute, Float32BufferAttribute, Mesh, Sphere, Vector3, type BufferGeometry, type Object3D } from 'three';
import { mergeParts, type Part } from './merge.ts';
import { MATERIALS } from './palette.ts';
import type { InstancedPart } from './props.ts';

/** How a walking model steps. All lengths in tiles. */
export interface Gait {
  /** Tiles walked in one walk cycle (one left and one right step). */
  readonly stride: number;
  /** How far a foot rises at the top of its swing. */
  readonly footLift: number;
  /** How far the body rises mid-step; zero while both feet are down. */
  readonly bodyBob: number;
  /**
   * Waddle: how far, in degrees, the body leans over the planted foot mid-stance; 0 for none. It leans about the x
   * axis through `hipHeight`, once each way per cycle, and passes upright as the weight changes feet.
   */
  readonly waddle: number;
  /** Height of the axis the body sways about: where the legs meet the body. */
  readonly hipHeight: number;
}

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
  /** Body leaned by this many radians about the hip axis; negative leans toward -z, over the left foot. */
  readonly sway: number;
}

/**
 * The pose at `phase` cycles; only the fractional part matters. Each foot spends half a cycle planted, sliding back
 * relative to the body at one stride per cycle (so with `phase = distance / gait.stride` it stays put on the ground),
 * and half a cycle swinging forward through the air. A foot swings ±stride/4 around its rest spot. The right foot runs
 * half a cycle behind the left. Phase 0 is mid-stride with both feet down: left forward, right back. The body sways
 * over whichever foot is planted: toward the left (-z) for the first half of the cycle, the right for the second.
 */
export function gaitPose(gait: Gait, phase: number): WalkPose {
  const cycle = fraction(phase);
  const right = rightCycle(cycle);
  return {
    left: { x: footX(gait, cycle), y: footY(gait, cycle) },
    right: { x: footX(gait, right), y: footY(gait, right) },
    bob: bodyBob(gait, cycle),
    sway: bodySway(gait, cycle),
  };
}

function fraction(value: number): number {
  return value - Math.floor(value);
}

function rightCycle(cycle: number): number {
  return fraction(cycle + 0.5);
}

function reach(gait: Gait): number {
  return gait.stride / 4;
}

// Each foot coordinate is its own scalar function, so `poseWalker` can write influences without building a pose.
function footX(gait: Gait, cycle: number): number {
  if (cycle < 0.5) return reach(gait) - gait.stride * cycle;
  return -reach(gait) + reach(gait) * (1 - Math.cos(Math.PI * swing(cycle)));
}

function footY(gait: Gait, cycle: number): number {
  if (cycle < 0.5) return 0;
  return gait.footLift * Math.sin(Math.PI * swing(cycle));
}

/** 0 → 1 across the swing half of the cycle. */
function swing(cycle: number): number {
  return (cycle - 0.5) * 2;
}

function bodyBob(gait: Gait, cycle: number): number {
  return gait.bodyBob * Math.sin(2 * Math.PI * cycle) ** 2;
}

function bodySway(gait: Gait, cycle: number): number {
  return -radians(gait.waddle) * Math.sin(2 * Math.PI * cycle);
}

function radians(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

/**
 * Morph targets, one per degree of freedom, each a unit move: a target's influence is the offset in tiles, or for
 * `sway` the lean in radians. `sway` exists only when the gait waddles.
 */
const MORPH = { leftX: 0, leftY: 1, rightX: 2, rightY: 3, bob: 4, sway: 5 } as const;
const X = 0;
const Y = 1;
const Z = 2;
/** Which targets move a vertex, and along which axis, by the part it belongs to. */
const LEFT_FOOT = [[MORPH.leftX, X], [MORPH.leftY, Y]] as const;
const RIGHT_FOOT = [[MORPH.rightX, X], [MORPH.rightY, Y]] as const;
const BODY = [[MORPH.bob, Y]] as const;

/**
 * Merges a walker into one geometry whose feet (and the body's bob and sway) move in the vertex shader through morph
 * targets, so shadows and every look follow them. Pose it with `poseWalker`.
 */
export function buildWalkerGeometry(gait: Gait, leftFoot: Part, rightFoot: Part, body: readonly Part[]): BufferGeometry {
  // Feet first, left then right, so their vertices are the first two runs.
  const geometry = mergeParts([leftFoot, rightFoot, ...body]);
  const leftEnd = leftFoot.geometry.getAttribute('position').count;
  const feetEnd = leftEnd + rightFoot.geometry.getAttribute('position').count;
  const count = geometry.getAttribute('position').count;
  const targetCount = gait.waddle > 0 ? MORPH.sway + 1 : MORPH.sway;
  const targets = Array.from({ length: targetCount }, () => new Float32Array(count * 3));
  for (let i = 0; i < count; i++) {
    const moves = i < leftEnd ? LEFT_FOOT : i < feetEnd ? RIGHT_FOOT : BODY;
    for (const [target, axis] of moves) setComponent(targets, target, i * 3 + axis);
  }
  // Bounds before the morphs, from the extreme poses: three's own would treat each unit target as fully applied.
  geometry.computeBoundingBox();
  const bounds = geometry.boundingBox ?? new Box3();
  const sway = targets[MORPH.sway];
  if (sway !== undefined) addSway(geometry, gait, feetEnd, sway, bounds);
  const feetBounds = new Box3().setFromBufferAttribute(firstPositions(geometry, feetEnd));
  bounds.expandByPoint(feetBounds.min.clone().add(new Vector3(-reach(gait), 0, 0)));
  bounds.expandByPoint(feetBounds.max.clone().add(new Vector3(reach(gait), gait.footLift, 0)));
  bounds.max.y += gait.bodyBob;
  geometry.boundingSphere = bounds.getBoundingSphere(new Sphere());

  geometry.morphTargetsRelative = true;
  geometry.morphAttributes.position = targets.map((target) => new Float32BufferAttribute(target, 3));

  return geometry;
}

/**
 * Fills the `sway` target for the body (every vertex from `bodyStart`): a rotation about the x axis through the hips,
 * linearised so one target covers it and its influence is the lean in radians. At 10° that stretches the body by
 * ~1.5%, too little to see. Widens `bounds` to the body leaned the full waddle each way.
 */
function addSway(geometry: BufferGeometry, gait: Gait, bodyStart: number, sway: Float32Array, bounds: Box3): void {
  const position = geometry.getAttribute('position');
  const lean = radians(gait.waddle);
  const vertex = new Vector3();
  const delta = new Vector3();
  const leaned = new Vector3();
  for (let i = bodyStart; i < position.count; i++) {
    vertex.fromBufferAttribute(position, i);
    delta.set(0, -vertex.z, vertex.y - gait.hipHeight);
    sway[i * 3 + Y] = delta.y;
    sway[i * 3 + Z] = delta.z;
    bounds.expandByPoint(leaned.copy(vertex).addScaledVector(delta, lean));
    bounds.expandByPoint(leaned.copy(vertex).addScaledVector(delta, -lean));
  }
}

function firstPositions(geometry: BufferGeometry, count: number): BufferAttribute {
  const position = geometry.getAttribute('position');
  const values = Array.from({ length: count * 3 }, (_, i) => position.getComponent(Math.floor(i / 3), i % 3));
  return new BufferAttribute(new Float32Array(values), 3);
}

function setComponent(targets: readonly Float32Array[], target: number, offset: number): void {
  const array = targets[target];
  if (array !== undefined) array[offset] = 1;
}

/**
 * Poses a walker built by `buildWalkerGeometry` and named `assetId` at `phase` cycles (see `gaitPose`). Writes five
 * per-object numbers (six with a waddle) and allocates nothing, so it's cheap enough for every frame.
 */
export function poseWalker(model: Object3D, assetId: string, gait: Gait, phase: number): void {
  const influences = model instanceof Mesh && model.name === assetId ? model.morphTargetInfluences : undefined;
  if (influences === undefined) throw new Error(`${model.name || 'object'} is not an ${assetId}`);
  const cycle = fraction(phase);
  const right = rightCycle(cycle);
  influences[MORPH.leftX] = footX(gait, cycle);
  influences[MORPH.leftY] = footY(gait, cycle);
  influences[MORPH.rightX] = footX(gait, right);
  influences[MORPH.rightY] = footY(gait, right);
  influences[MORPH.bob] = bodyBob(gait, cycle);
  if (gait.waddle > 0) influences[MORPH.sway] = bodySway(gait, cycle);
}

/**
 * A walker's instanced parts: one `body` on the same geometry as its `createModel` mesh (morph targets included),
 * dithering by `INSTANCE_FADE`. The shadow dithers by the same fade, so it thickens with the body instead of popping in
 * partway.
 */
export function instancedWalker(geometry: BufferGeometry): readonly InstancedPart[] {
  return [
    {
      name: 'body',
      geometry,
      material: MATERIALS.instancedEnemyParts,
      depthMaterial: MATERIALS.instancedEnemyShadow,
      castShadow: true,
      receiveShadow: false,
    },
  ];
}

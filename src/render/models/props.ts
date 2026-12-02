import {
  type BufferGeometry,
  ConeGeometry,
  CylinderGeometry,
  DodecahedronGeometry,
  Euler,
  type Material,
  Matrix4,
  Quaternion,
  Vector3,
} from 'three';
import { mergeParts, type Part } from './merge.ts';
import { MATERIALS, PALETTE } from './palette.ts';

/**
 * One part of an instanced model: render plumbing draws it as one `InstancedMesh` (per region for props and terrain,
 * one for the whole map for enemies and health bars).
 */
export interface InstancedPart {
  /** What the part is, so plumbing can tint one part alone (`canopy`, not `trunk`). */
  readonly name: string;
  readonly geometry: BufferGeometry;
  readonly material: Material;
  readonly castShadow: boolean;
  readonly receiveShadow: boolean;
  /**
   * Enemy parts only: the shadow-pass material, which plumbing sets as the mesh's `customDepthMaterial` so the shadow
   * dithers by `INSTANCE_FADE` like the colour pass. Props leave it unset.
   */
  readonly depthMaterial?: Material;
}

function place(x: number, y: number, z: number, scale: readonly [number, number, number], yaw = 0, tilt = 0): Matrix4 {
  return new Matrix4().compose(
    new Vector3(x, y, z),
    new Quaternion().setFromEuler(new Euler(tilt, yaw, 0, 'YXZ')),
    new Vector3(...scale),
  );
}

/**
 * Flattens every vertex below the ground onto it, so a prop sits on y = 0 with a flat base (a rock bedded in the soil)
 * instead of poking through the ground into the shadow below.
 */
function groundBase(geometry: BufferGeometry): BufferGeometry {
  const position = geometry.getAttribute('position');
  for (let i = 0; i < position.count; i++) {
    if (position.getY(i) < 0) position.setY(i, 0);
  }
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}

function merged(parts: readonly Part[]): BufferGeometry {
  return groundBase(mergeParts(parts));
}

// Tree: a short trunk under two stacked six-sided cones, the upper one turned half a facet so their edges interleave.
// ~0.5 tiles across and ~0.85 tall, the trunk showing under the lower tier: smaller than a tower, so 2–4 per forest tile read as woodland, not as giant pines.
const TRUNK_HEIGHT = 0.26;
const treeTrunk = merged([
  {
    geometry: new CylinderGeometry(0.035, 0.05, TRUNK_HEIGHT, 5).translate(0, TRUNK_HEIGHT / 2, 0),
    color: PALETTE.trunk,
  },
]);
const treeCanopy = merged([
  { geometry: new ConeGeometry(0.25, 0.42, 6).translate(0, 0.2 + 0.21, 0), color: PALETTE.canopyDark },
  {
    geometry: new ConeGeometry(0.18, 0.38, 6).rotateY(Math.PI / 6).translate(0, 0.46 + 0.19, 0),
    color: PALETTE.canopy,
  },
]);

// Rock: one squat stone and a pebble at its foot, bedded into the ground. ~0.3 tiles across, ~0.12 tall: decoration
// that never hides a unit. Lighter than the gold deposit's outcrop and without nuggets, so the two never mix up.
const stoneGeometry = new DodecahedronGeometry(1, 0);
const rockGeometry = merged([
  { geometry: stoneGeometry, color: PALETTE.rock, matrix: place(0, 0.04, 0, [0.15, 0.1, 0.12], 0.4) },
  { geometry: stoneGeometry, color: PALETTE.rockDark, matrix: place(0.13, 0.01, -0.11, [0.07, 0.06, 0.06], 1.2) },
]);

// Tuft: five thin three-sided blades leaning out from one root, light and dark alternating so it shows on grass.
const bladeGeometry = new ConeGeometry(0.028, 1, 3).translate(0, 0.5, 0);
const BLADES = [
  { angle: 0, height: 0.24, lean: 0.15, color: PALETTE.tuft },
  { angle: 1.3, height: 0.18, lean: 0.4, color: PALETTE.tuftDark },
  { angle: 2.5, height: 0.21, lean: 0.35, color: PALETTE.tuft },
  { angle: 3.8, height: 0.16, lean: 0.45, color: PALETTE.tuftDark },
  { angle: 5.0, height: 0.2, lean: 0.35, color: PALETTE.tuft },
] as const;
const tuftGeometry = merged(
  BLADES.map(({ angle, height, lean, color }) => ({
    geometry: bladeGeometry,
    color,
    matrix: place(Math.cos(angle) * 0.04, 0, Math.sin(angle) * 0.04, [1, height, 1], -angle + Math.PI / 2, lean),
  })),
);

/**
 * `prop.tree`: a two-tier conifer, ~0.5 tiles across, ~0.85 tall, centred on its trunk. Two parts, so plumbing can
 * jitter the canopy's tint per instance without staining the trunk: `trunk` and `canopy`. Casts shadows.
 */
export const TREE: readonly InstancedPart[] = [
  { name: 'trunk', geometry: treeTrunk, material: MATERIALS.terrainParts, castShadow: true, receiveShadow: true },
  { name: 'canopy', geometry: treeCanopy, material: MATERIALS.terrainParts, castShadow: true, receiveShadow: true },
];

/** `prop.rock`: a low stone and a pebble, ~0.3 tiles across. One part; no shadow, as decoration. */
export const ROCK: readonly InstancedPart[] = [
  { name: 'rock', geometry: rockGeometry, material: MATERIALS.terrainParts, castShadow: false, receiveShadow: true },
];

/** `prop.tuft`: a clump of five grass blades, ~0.15 tiles across, ~0.25 tall. One part; no shadow. */
export const TUFT: readonly InstancedPart[] = [
  { name: 'tuft', geometry: tuftGeometry, material: MATERIALS.terrainParts, castShadow: false, receiveShadow: true },
];

import { DodecahedronGeometry, Euler, Matrix4, Mesh, OctahedronGeometry, Quaternion, Vector3 } from 'three';
import { mergeParts, type Part } from './merge.ts';
import { FINISHES, MATERIALS, PALETTE } from './palette.ts';

const rockGeometry = new DodecahedronGeometry(1, 0);
const nuggetGeometry = new OctahedronGeometry(1, 0);

interface Placement {
  readonly x: number;
  readonly z: number;
  readonly radius: number;
  /** Squash of the unit shape, as [x, y, z] factors of `radius`. */
  readonly scale: readonly [number, number, number];
  readonly yaw: number;
  readonly color: number;
}

function matrixOf({ x, z, radius, scale, yaw }: Placement, y: number, tilt = 0): Matrix4 {
  return new Matrix4().compose(
    new Vector3(x, y, z),
    new Quaternion().setFromEuler(new Euler(tilt, yaw, tilt / 2)),
    new Vector3(radius * scale[0], radius * scale[1], radius * scale[2]),
  );
}

// Flattened stones, sunk two thirds into the ground so they read as bedrock breaking the grass, not loose boulders.
const ROCKS: readonly Placement[] = [
  { x: 0.02, z: -0.02, radius: 0.21, scale: [1.2, 0.55, 1], yaw: 0.3, color: PALETTE.rock },
  { x: -0.2, z: 0.17, radius: 0.14, scale: [1, 0.65, 1.1], yaw: 1.1, color: PALETTE.rockDark },
  { x: 0.23, z: 0.13, radius: 0.12, scale: [1.1, 0.6, 0.9], yaw: 0.7, color: PALETTE.rock },
  { x: 0.1, z: -0.25, radius: 0.13, scale: [1, 0.5, 1], yaw: 2.1, color: PALETTE.rockDark },
  { x: -0.19, z: -0.19, radius: 0.1, scale: [1, 0.6, 1], yaw: 0.2, color: PALETTE.rock },
  { x: 0.31, z: -0.12, radius: 0.08, scale: [1, 0.7, 1], yaw: 1.6, color: PALETTE.rockDark },
];
const ROCK_SINK = 0.35;

// Nuggets: two crown the outcrop, the rest ring its edge between the mine's legs (mine.ts, at 0°, 120° and 240°), so
// ore still shows once a mine stands on the deposit.
const NUGGETS: readonly (Placement & { readonly y: number })[] = [
  { x: 0, z: 0, y: 0.15, radius: 0.075, scale: [1, 1.3, 1], yaw: 0.4, color: PALETTE.gold },
  { x: 0.08, z: -0.09, y: 0.12, radius: 0.05, scale: [1, 1.2, 1], yaw: 1.2, color: PALETTE.goldDark },
  { x: 0.18, z: 0.31, y: 0.05, radius: 0.075, scale: [1, 1.3, 1], yaw: 0.9, color: PALETTE.gold },
  { x: -0.36, z: 0.02, y: 0.05, radius: 0.075, scale: [1, 1.2, 1], yaw: 0.1, color: PALETTE.gold },
  { x: 0.18, z: -0.32, y: 0.04, radius: 0.065, scale: [1, 1.3, 1], yaw: 0.6, color: PALETTE.gold },
  { x: -0.1, z: 0.22, y: 0.11, radius: 0.05, scale: [1, 1.2, 1], yaw: 0.3, color: PALETTE.gold },
  { x: 0.26, z: 0.1, y: 0.1, radius: 0.045, scale: [1, 1.2, 1], yaw: 1.4, color: PALETTE.gold },
  { x: -0.3, z: -0.12, y: 0.03, radius: 0.045, scale: [1, 1, 1], yaw: 0.8, color: PALETTE.goldDark },
];

const parts: Part[] = [
  ...ROCKS.map((rock) => ({
    geometry: rockGeometry,
    color: rock.color,
    finish: FINISHES.flat,
    matrix: matrixOf(rock, rock.radius * rock.scale[1] * ROCK_SINK),
  })),
  ...NUGGETS.map((nugget) => ({
    geometry: nuggetGeometry,
    color: nugget.color,
    finish: FINISHES.metal,
    matrix: matrixOf(nugget, nugget.y, 0.35),
  })),
];

const depositGeometry = mergeParts(parts);

/**
 * `deposit.gold`: a low outcrop of grey stone with gold nuggets in and around it; ~0.8 tiles across, ~0.2 tall, so it
 * hides nothing standing behind it. Stones sink below y = 0 into the ground. Has no front. One merged, vertex-coloured
 * mesh with no named parts, sharing the towers' material: one draw call, casting and receiving shadows (a mine's).
 */
export function createDeposit(): Mesh {
  const deposit = new Mesh(depositGeometry, MATERIALS.towerParts);
  deposit.name = 'deposit.gold';
  deposit.castShadow = true;
  deposit.receiveShadow = true;
  return deposit;
}

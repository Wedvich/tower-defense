import { CircleGeometry, DodecahedronGeometry, Euler, Matrix4, Mesh, OctahedronGeometry, Quaternion, Vector3 } from 'three';
import { mergeParts, type Finish, type Part } from './merge.ts';
import { FINISHES, MATERIALS, PALETTE } from './palette.ts';

const rockGeometry = new DodecahedronGeometry(1, 0);
const oreGeometry = new OctahedronGeometry(1, 0);
// Irregular nine-sided patch, lying flat just over the grass.
const soilGeometry = new CircleGeometry(1, 9).rotateX(-Math.PI / 2);
const SOIL_LIFT = 0.004;

interface Placement {
  readonly x: number;
  readonly z: number;
  /** Height of the part's centre. */
  readonly y: number;
  readonly radius: number;
  /** Squash of the unit shape, as [x, y, z] factors of `radius`. */
  readonly scale: readonly [number, number, number];
  readonly yaw: number;
  /** Lean off upright, radians. */
  readonly tilt?: number;
  readonly color: number;
}

function partOf(geometry: Part['geometry'], finish: Finish, { x, y, z, radius, scale, yaw, tilt = 0, color }: Placement): Part {
  const matrix = new Matrix4().compose(
    new Vector3(x, y, z),
    new Quaternion().setFromEuler(new Euler(tilt, yaw, tilt / 2, 'YXZ')),
    new Vector3(radius * scale[0], radius * scale[1], radius * scale[2]),
  );
  return { geometry, color, finish, matrix };
}

// Dark stone, sunk well into the ground, so the outcrop is a low dark bed the gold stands out of. Darker than the map's
// scattered rocks (props.ts, mostly `rock`), so the two never read alike.
const ROCKS: readonly Placement[] = [
  { x: 0, z: 0, y: 0.03, radius: 0.22, scale: [1.2, 0.45, 1], yaw: 0.3, color: PALETTE.rockDark },
  { x: -0.22, z: 0.17, y: 0.02, radius: 0.12, scale: [1, 0.55, 1.1], yaw: 1.1, color: PALETTE.rock },
  { x: 0.22, z: 0.14, y: 0.02, radius: 0.11, scale: [1.1, 0.55, 0.9], yaw: 0.7, color: PALETTE.rockDark },
  { x: 0.08, z: -0.25, y: 0.02, radius: 0.12, scale: [1, 0.5, 1], yaw: 2.1, color: PALETTE.rockDark },
  { x: -0.2, z: -0.17, y: 0.015, radius: 0.09, scale: [1, 0.6, 1], yaw: 0.2, color: PALETTE.rock },
];

// Ore: a crown of tall gold crystals breaking out of the bed, the shape and colour that say "gold" at a glance. The
// crown stays under the mine's housing (mine.ts, from y = 0.3), so a mine on the deposit hides none of it oddly.
const CROWN: readonly Placement[] = [
  { x: 0.01, z: 0, y: 0.16, radius: 0.11, scale: [1, 1.5, 1], yaw: 0.4, color: PALETTE.gold },
  { x: 0.13, z: -0.08, y: 0.12, radius: 0.085, scale: [1, 1.5, 1], yaw: 1.2, tilt: 0.45, color: PALETTE.gold },
  { x: -0.13, z: -0.05, y: 0.11, radius: 0.08, scale: [1, 1.5, 1], yaw: 2.6, tilt: 0.5, color: PALETTE.gold },
  { x: -0.04, z: 0.14, y: 0.11, radius: 0.085, scale: [1, 1.4, 1], yaw: 4.4, tilt: 0.5, color: PALETTE.gold },
  { x: 0.14, z: 0.1, y: 0.08, radius: 0.065, scale: [1, 1.3, 1], yaw: 5.3, tilt: 0.6, color: PALETTE.goldDark },
];

// Chunky nuggets on the bed's rim, between the mine's legs (mine.ts, at 0°, 120° and 240° round y from +x), so ore
// still shows once a mine stands on the deposit.
const NUGGETS: readonly Placement[] = [
  { x: 0.18, z: 0.31, y: 0.05, radius: 0.1, scale: [1, 1.1, 1], yaw: 0.9, tilt: 0.35, color: PALETTE.gold },
  { x: 0.29, z: 0.22, y: 0.03, radius: 0.055, scale: [1, 1, 1], yaw: 0.3, tilt: 0.35, color: PALETTE.goldDark },
  { x: -0.36, z: 0.02, y: 0.05, radius: 0.1, scale: [1, 1.1, 1], yaw: 0.1, tilt: 0.35, color: PALETTE.gold },
  { x: -0.31, z: -0.14, y: 0.03, radius: 0.055, scale: [1, 1, 1], yaw: 0.8, tilt: 0.35, color: PALETTE.goldDark },
  { x: 0.18, z: -0.32, y: 0.05, radius: 0.095, scale: [1, 1.1, 1], yaw: 0.6, tilt: 0.35, color: PALETTE.gold },
  { x: 0.3, z: -0.2, y: 0.03, radius: 0.05, scale: [1, 1, 1], yaw: 1.4, tilt: 0.35, color: PALETTE.gold },
];

// Gold-stained soil round the outcrop: a warm patch that still marks the tile zoomed out, where the ore is a few pixels.
const SOIL: Placement = { x: 0, z: 0, y: SOIL_LIFT, radius: 0.43, scale: [1, 1, 0.88], yaw: 0.35, color: PALETTE.goldSoil };

const depositGeometry = mergeParts([
  partOf(soilGeometry, FINISHES.flat, SOIL),
  ...ROCKS.map((rock) => partOf(rockGeometry, FINISHES.flat, rock)),
  ...CROWN.map((crystal) => partOf(oreGeometry, FINISHES.metal, crystal)),
  ...NUGGETS.map((nugget) => partOf(oreGeometry, FINISHES.metal, nugget)),
]);

/**
 * `deposit.gold`: a crown of gold crystals breaking out of a low bed of dark stone, chunky nuggets round its rim, on a
 * patch of gold-stained soil; ~0.85 tiles across, ~0.3 tall, so it hides nothing standing behind it. Stones sink below
 * y = 0 into the ground. Has no front. One merged, vertex-coloured mesh with no named parts, sharing the towers'
 * material: one draw call, casting and receiving shadows (a mine's).
 */
export function createDeposit(): Mesh {
  const deposit = new Mesh(depositGeometry, MATERIALS.towerParts);
  deposit.name = 'deposit.gold';
  deposit.castShadow = true;
  deposit.receiveShadow = true;
  return deposit;
}

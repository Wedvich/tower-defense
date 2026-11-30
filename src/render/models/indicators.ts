import { BufferGeometry, Float32BufferAttribute, Mesh, MeshBasicMaterial } from 'three';
import { PALETTE } from './palette.ts';

/** Above path tiles (0.01) so they never z-fight; low enough to read as painted on the ground. */
export const INDICATOR_LIFT = 0.02;

/**
 * One ring of a radial profile: `distance` from the centre (1 = the shape's edge), and the vertex
 * `alpha` and `shade` (multiplied into the material colour) there. Values blend linearly between rings.
 */
interface Stop {
  readonly distance: number;
  readonly alpha: number;
  readonly shade: number;
}

/**
 * Range circle profile. Render scales the circle by the tower's range (2 to 8 tiles), so every width here grows
 * with it: a solid edge wide enough to see at radius 2 would be a fat band at 8. Instead the solid core is thin
 * (0.015 → 0.03 tiles at r2, 0.12 at r8) and a soft inner glow carries it at small radii; at large radii the glow
 * just reads as a gradient, not as a thicker line.
 */
const RANGE_PROFILE: readonly Stop[] = [
  { distance: 0, alpha: 0.05, shade: 0.85 },
  { distance: 0.8, alpha: 0.1, shade: 0.85 },
  { distance: 0.95, alpha: 0.22, shade: 0.9 },
  { distance: 0.985, alpha: 0.9, shade: 1 },
  { distance: 1, alpha: 0.9, shade: 1 },
];

/** Tile outline profile, by half-extent (1 = the tile's edge): a faint fill and a crisp frame 0.06 tiles wide. */
const TILE_PROFILE: readonly Stop[] = [
  { distance: 0, alpha: 0.12, shade: 0.85 },
  { distance: 0.86, alpha: 0.12, shade: 0.85 },
  { distance: 0.88, alpha: 0.9, shade: 1 },
  { distance: 1, alpha: 0.9, shade: 1 },
];

/** Enough that the edge stays round at radius 8: the chord sags ~0.008 tiles there. */
const CIRCLE_SEGMENTS = 72;

/**
 * Flat geometry in the XZ plane at `INDICATOR_LIFT`, facing up: one ring of vertices per stop, each `outline` point
 * scaled by the stop's distance, joined by quads. Alpha lives in a 4-component colour attribute so the whole shape,
 * fill and edge, is one draw call with one ordinary material that `setLook` can tint.
 */
function profileGeometry(outline: readonly (readonly [number, number])[], stops: readonly Stop[]): BufferGeometry {
  const positions: number[] = [];
  const colors: number[] = [];
  for (const stop of stops) {
    for (const [x, z] of outline) {
      positions.push(x * stop.distance, INDICATOR_LIFT, z * stop.distance);
      colors.push(stop.shade, stop.shade, stop.shade, stop.alpha);
    }
  }
  const n = outline.length;
  const indices: number[] = [];
  for (let ring = 0; ring < stops.length - 1; ring++) {
    for (let i = 0; i < n; i++) {
      const a = ring * n + i;
      const b = ring * n + ((i + 1) % n);
      // Counter-clockwise seen from above (+y), so the front face points up at the camera.
      indices.push(a, b, b + n, a, b + n, a + n);
    }
  }
  return new BufferGeometry()
    .setAttribute('position', new Float32BufferAttribute(positions, 3))
    .setAttribute('color', new Float32BufferAttribute(colors, 4))
    .setIndex(indices);
}

function circleOutline(segments: number): [number, number][] {
  return Array.from({ length: segments }, (_, i) => {
    const angle = (i / segments) * Math.PI * 2;
    return [Math.cos(angle), Math.sin(angle)];
  });
}

const SQUARE_OUTLINE: readonly (readonly [number, number])[] = [
  [0.5, -0.5],
  [0.5, 0.5],
  [-0.5, 0.5],
  [-0.5, -0.5],
];

// Built once and shared: there is one range circle and one tile outline on screen at a time.
const rangeGeometry = profileGeometry(circleOutline(CIRCLE_SEGMENTS), RANGE_PROFILE);
const tileGeometry = profileGeometry(SQUARE_OUTLINE, TILE_PROFILE);

// Unlit so it reads the same in sun and shadow. No depth writes: units and health bars always draw over it.
const indicatorMaterial = new MeshBasicMaterial({
  color: PALETTE.groundIndicator,
  vertexColors: true,
  transparent: true,
  depthWrite: false,
});

function flatIndicator(name: string, geometry: BufferGeometry): Mesh {
  const mesh = new Mesh(geometry, indicatorMaterial);
  mesh.name = name;
  // First among transparent objects, so a ghost tower (also translucent, no depth) is drawn over it.
  mesh.renderOrder = -1;
  return mesh;
}

/**
 * `indicator.range`: flat circle of radius 1 on the ground, origin at its centre; 1 draw call.
 * Render scales x and z by the tower's range. Soft fill, crisp edge; reads at radii 2 to 8.
 */
export function createRangeIndicator(): Mesh {
  return flatIndicator('indicator.range', rangeGeometry);
}

/** `indicator.tile`: flat 1×1 tile outline on the ground with a faint fill, origin at its centre; 1 draw call. */
export function createTileIndicator(): Mesh {
  return flatIndicator('indicator.tile', tileGeometry);
}

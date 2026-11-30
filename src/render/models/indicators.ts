import { BufferGeometry, Float32BufferAttribute, Mesh, MeshBasicMaterial, type WebGLProgramParametersWithUniforms } from 'three';
import { HEALTH_BAR_FRAME } from './healthbar.ts';
import { PALETTE } from './palette.ts';

/** Above path tiles (0.01) so they never z-fight; low enough to read as painted on the ground. */
export const INDICATOR_LIFT = 0.02;

/**
 * One ring of a radial profile: `distance` from the centre (1 = the shape's edge), and the vertex
 * `alpha` and `shade` (multiplied into the material colour) there. Values blend linearly between rings.
 * `inset` rings are pulled in by `RANGE_STROKE` tiles in the vertex shader; see `RangeMaterial`.
 */
interface Stop {
  readonly distance: number;
  readonly alpha: number;
  readonly shade: number;
  readonly inset?: boolean;
}

/** Range circle stroke width in tiles, at every range: the health bars' frame, so the two read as one line weight. */
export const RANGE_STROKE = HEALTH_BAR_FRAME;

/**
 * Range circle profile: a flat faint fill, then a hard step to a solid stroke. Render scales the circle by the tower's
 * range, so a stroke width in the geometry would grow with it; instead the two rings at the stroke's inner edge sit
 * at distance 1 and the shader pulls them in by `RANGE_STROKE` tiles. Two rings there, one per side, make the step
 * hard: a zero-width quad between them, no blend.
 */
const RANGE_PROFILE: readonly Stop[] = [
  { distance: 0, alpha: 0.08, shade: 0.85 },
  { distance: 1, alpha: 0.08, shade: 0.85, inset: true },
  { distance: 1, alpha: 0.9, shade: 1, inset: true },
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
  const insets: number[] = [];
  for (const stop of stops) {
    for (const [x, z] of outline) {
      positions.push(x * stop.distance, INDICATOR_LIFT, z * stop.distance);
      colors.push(stop.shade, stop.shade, stop.shade, stop.alpha);
      insets.push(stop.inset === true ? 1 : 0);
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
  const geometry = new BufferGeometry()
    .setAttribute('position', new Float32BufferAttribute(positions, 3))
    .setAttribute('color', new Float32BufferAttribute(colors, 4))
    .setIndex(indices);
  if (insets.includes(1)) geometry.setAttribute('strokeInset', new Float32BufferAttribute(insets, 1));
  return geometry;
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

/**
 * Radius in tiles of a range circle vertex at profile `distance`, on a circle scaled to `range`: what `RangeMaterial`'s
 * vertex shader computes. Inset vertices land `RANGE_STROKE` tiles inside the edge at any range.
 */
export function rangeVertexRadius(distance: number, inset: boolean, range: number): number {
  return distance * range * (inset ? 1 - RANGE_STROKE / range : 1);
}

/**
 * The indicator material plus the stroke inset: reads the circle's scale (the range) from `modelMatrix`, so the stroke
 * keeps its width with no per-frame work. A subclass, not an `onBeforeCompile` assigned to an instance, because
 * `setLook` clones materials for ghost and blocked looks and `clone()` keeps the class but not instance functions.
 */
class RangeMaterial extends MeshBasicMaterial {
  override onBeforeCompile(shader: WebGLProgramParametersWithUniforms): void {
    shader.vertexShader = insetStrokeShader(shader.vertexShader);
  }
}

/** Adds the stroke inset to a three.js mesh vertex shader: `rangeVertexRadius`, in GLSL, in object space. */
export function insetStrokeShader(vertexShader: string): string {
  return vertexShader
    .replace('#include <common>', '#include <common>\nattribute float strokeInset;')
    .replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>\ntransformed.xz *= 1.0 - strokeInset * ${RANGE_STROKE.toFixed(6)} / length(modelMatrix[0].xyz);`,
    );
}

// Unlit so it reads the same in sun and shadow. No depth writes: units and health bars always draw over it.
const INDICATOR_MATERIAL_PARAMETERS = {
  color: PALETTE.groundIndicator,
  vertexColors: true,
  transparent: true,
  depthWrite: false,
} as const;
const indicatorMaterial = new MeshBasicMaterial(INDICATOR_MATERIAL_PARAMETERS);
const rangeMaterial = new RangeMaterial(INDICATOR_MATERIAL_PARAMETERS);

function flatIndicator(name: string, geometry: BufferGeometry, material: MeshBasicMaterial): Mesh {
  const mesh = new Mesh(geometry, material);
  mesh.name = name;
  // First among transparent objects, so a ghost tower (also translucent, no depth) is drawn over it.
  mesh.renderOrder = -1;
  return mesh;
}

/**
 * `indicator.range`: flat circle of radius 1 on the ground, origin at its centre; 1 draw call.
 * Render scales x and z by the tower's range (equally: the shader reads x). Flat faint fill and a solid stroke
 * `RANGE_STROKE` tiles wide at any range.
 */
export function createRangeIndicator(): Mesh {
  return flatIndicator('indicator.range', rangeGeometry, rangeMaterial);
}

/** `indicator.tile`: flat 1×1 tile outline on the ground with a faint fill, origin at its centre; 1 draw call. */
export function createTileIndicator(): Mesh {
  return flatIndicator('indicator.tile', tileGeometry, indicatorMaterial);
}

import {
  BufferGeometry,
  Float32BufferAttribute,
  Mesh,
  MeshBasicMaterial,
  Vector2,
  Vector4,
  type Matrix4,
  type WebGLProgramParametersWithUniforms,
} from 'three';
import { HEALTH_BAR_FRAME } from './healthbar.ts';
import { PALETTE } from './palette.ts';

/** Above the ground chunks (y = 0) so they never z-fight; low enough to read as painted on the ground. */
export const INDICATOR_LIFT = 0.02;

/**
 * Stroke width of the ground indicators, in view-space units: the health-bar frame faces the camera, so this is its
 * on-screen thickness. The camera is orthographic, so view units map to pixels by one factor in x and y, whatever the
 * window size; `StrokeMaterial` lays the stroke out in view space and needs no viewport uniform.
 */
export const INDICATOR_STROKE = HEALTH_BAR_FRAME;

/**
 * One ring of a profile: `distance` from the centre (1 = the shape's edge), and the vertex `alpha` and `shade`
 * (multiplied into the material colour) there. Values blend linearly between rings. `inset` rings sit on the edge in
 * the geometry; the vertex shader pulls them in by `INDICATOR_STROKE` on screen, making the stroke.
 */
interface Stop {
  readonly distance: number;
  readonly alpha: number;
  readonly shade: number;
  readonly inset?: boolean;
}

/**
 * A flat fill, then a hard step to a solid stroke. Two inset rings, one per side of the step, make a zero-width quad
 * between fill and stroke, so nothing blends.
 */
function strokedProfile(fillAlpha: number): readonly Stop[] {
  return [
    { distance: 0, alpha: fillAlpha, shade: 0.85 },
    { distance: 1, alpha: fillAlpha, shade: 0.85, inset: true },
    { distance: 1, alpha: 0.9, shade: 1, inset: true },
    { distance: 1, alpha: 0.9, shade: 1 },
  ];
}

const RANGE_PROFILE = strokedProfile(0.08);
const TILE_PROFILE = strokedProfile(0.12);

/** Enough that the edge stays round at radius 8: the chord sags ~0.008 tiles there. */
const CIRCLE_SEGMENTS = 72;

type Outline = readonly (readonly [number, number])[];

/**
 * Flat geometry in the XZ plane at `INDICATOR_LIFT`, facing up: one ring of vertices per stop, each `outline` point
 * scaled by the stop's distance, joined by quads. Alpha lives in a 4-component colour attribute so the whole shape,
 * fill and stroke, is one draw call with one ordinary material that `setLook` can tint. `strokeInset` marks the
 * stroke's inner ring; `edgeIn` and `edgeOut` are the outline edges into and out of each point, for the shader's miter.
 */
function profileGeometry(outline: Outline, stops: readonly Stop[]): BufferGeometry {
  const n = outline.length;
  const at = (i: number): readonly [number, number] => outline[(i + n) % n] ?? [0, 0];
  const positions: number[] = [];
  const colors: number[] = [];
  const insets: number[] = [];
  const edgesIn: number[] = [];
  const edgesOut: number[] = [];
  for (const stop of stops) {
    for (let i = 0; i < n; i++) {
      const [x, z] = at(i);
      const [px, pz] = at(i - 1);
      const [nx, nz] = at(i + 1);
      positions.push(x * stop.distance, INDICATOR_LIFT, z * stop.distance);
      colors.push(stop.shade, stop.shade, stop.shade, stop.alpha);
      insets.push(stop.inset === true ? 1 : 0);
      edgesIn.push(x - px, z - pz);
      edgesOut.push(nx - x, nz - z);
    }
  }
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
    .setAttribute('strokeInset', new Float32BufferAttribute(insets, 1))
    .setAttribute('edgeIn', new Float32BufferAttribute(edgesIn, 2))
    .setAttribute('edgeOut', new Float32BufferAttribute(edgesOut, 2))
    .setIndex(indices);
}

function circleOutline(segments: number): [number, number][] {
  return Array.from({ length: segments }, (_, i) => {
    const angle = (i / segments) * Math.PI * 2;
    return [Math.cos(angle), Math.sin(angle)];
  });
}

const SQUARE_OUTLINE: Outline = [
  [0.5, -0.5],
  [0.5, 0.5],
  [-0.5, 0.5],
  [-0.5, -0.5],
];

// Built once and shared: there is one range circle and one tile outline on screen at a time.
const rangeGeometry = profileGeometry(circleOutline(CIRCLE_SEGMENTS), RANGE_PROFILE);
const tileGeometry = profileGeometry(SQUARE_OUTLINE, TILE_PROFILE);

/**
 * World XZ offset that moves a point on an indicator's edge `INDICATOR_STROKE` inward on screen, measured
 * perpendicular to both outline edges at that point (a miter), while keeping it on the ground. `edgeIn`, `edgeOut` and
 * `position` are object-space XZ. What `STROKE_VERTEX` computes, in TypeScript, so tests can check it without WebGL.
 */
export function strokeOffset(
  view: Matrix4,
  model: Matrix4,
  position: Vector2,
  edgeIn: Vector2,
  edgeOut: Vector2,
): Vector2 {
  // Ground XZ to view XY: linear for an orthographic camera.
  const groundToView = (v: Vector2): Vector2 => {
    const out = new Vector4(v.x, 0, v.y, 0).applyMatrix4(view);
    return new Vector2(out.x, out.y);
  };
  const toWorld = (v: Vector2): Vector2 => {
    const out = new Vector4(v.x, 0, v.y, 0).applyMatrix4(model);
    return new Vector2(out.x, out.z);
  };
  const inward = groundToView(toWorld(position).negate());
  const normalOf = (edge: Vector2): Vector2 => {
    const t = groundToView(toWorld(edge));
    const n = new Vector2(-t.y, t.x).normalize();
    return n.dot(inward) < 0 ? n.negate() : n;
  };
  const a = normalOf(edgeIn);
  const b = normalOf(edgeOut);
  // (a + b) / (1 + a·b) is `INDICATOR_STROKE` from both edge lines; just `a` where they are parallel.
  const miter = a.clone().add(b).divideScalar(1 + a.dot(b)).multiplyScalar(INDICATOR_STROKE);
  const x = groundToView(new Vector2(1, 0));
  const z = groundToView(new Vector2(0, 1));
  const det = x.x * z.y - z.x * x.y;
  return new Vector2((miter.x * z.y - z.x * miter.y) / det, (x.x * miter.y - miter.x * x.y) / det);
}

/** `strokeOffset` in GLSL. `viewMatrix` is a rotation for this camera, so its upper 3×3 maps directions. */
const STROKE_VERTEX = /* glsl */ `
vec2 groundToView(vec2 v) { return (viewMatrix * vec4(v.x, 0.0, v.y, 0.0)).xy; }
vec2 objectToWorld(vec2 v) { return (modelMatrix * vec4(v.x, 0.0, v.y, 0.0)).xz; }
vec2 strokeNormal(vec2 edge, vec2 inward) {
  vec2 t = groundToView(objectToWorld(edge));
  vec2 n = normalize(vec2(-t.y, t.x));
  return dot(n, inward) < 0.0 ? -n : n;
}
vec2 strokeOffset(vec2 position, vec2 edgeIn, vec2 edgeOut) {
  vec2 inward = groundToView(-objectToWorld(position));
  vec2 a = strokeNormal(edgeIn, inward);
  vec2 b = strokeNormal(edgeOut, inward);
  vec2 miter = (a + b) / (1.0 + dot(a, b)) * ${INDICATOR_STROKE.toFixed(6)};
  return inverse(mat2(groundToView(vec2(1.0, 0.0)), groundToView(vec2(0.0, 1.0)))) * miter;
}
`;

/**
 * Dash period along a dashed stroke, in tiles of arc (#633). World units, so a bigger ring gets more dashes rather than
 * longer ones; the shader rounds to a whole number per turn so no dash is cut short at the seam.
 */
export const DASH_PERIOD = 0.7;
/** Share of each period that is drawn; the rest is a gap through to the ground. */
export const DASH_DUTY = 0.6;

/**
 * Adds the stroke inset to a three.js mesh vertex shader: the inset ring moves by `strokeOffset` in world space. With
 * `dashed`, also passes `dashFragmentShader` the object-space position and the object's ground scale.
 */
export function strokeVertexShader(vertexShader: string, dashed = false): string {
  const dashVaryings = dashed ? 'varying vec2 vDashLocal;\nvarying float vDashScale;\n' : '';
  const dashWrites = dashed ? '\nvDashLocal = position.xz;\nvDashScale = length(modelMatrix[0].xyz);' : '';
  return vertexShader
    .replace(
      '#include <common>',
      `#include <common>
attribute float strokeInset;
attribute vec2 edgeIn;
attribute vec2 edgeOut;
${dashVaryings}${STROKE_VERTEX}`,
    )
    .replace(
      '#include <project_vertex>',
      `vec4 strokeWorld = modelMatrix * vec4(transformed, 1.0);
if (strokeInset > 0.5) strokeWorld.xz += strokeOffset(position.xz, edgeIn, edgeOut);
vec4 mvPosition = viewMatrix * strokeWorld;
gl_Position = projectionMatrix * mvPosition;${dashWrites}`,
    );
}

/**
 * Cuts the stroke of a three.js basic fragment shader into dashes around the object's centre, leaving the fill whole.
 * Stroke and fill differ in vertex alpha (`strokedProfile`) and the step between them is a zero-width quad, so
 * `vColor.a` tells them apart with no blend.
 */
export function dashFragmentShader(fragmentShader: string): string {
  return fragmentShader
    .replace(
      '#include <common>',
      `#include <common>
varying vec2 vDashLocal;
varying float vDashScale;`,
    )
    .replace(
      '#include <color_fragment>',
      `#include <color_fragment>
if (vColor.a > 0.5) {
  float dashes = max(1.0, floor(PI2 * vDashScale / ${DASH_PERIOD.toFixed(6)} + 0.5));
  if (fract(atan(vDashLocal.y, vDashLocal.x) / PI2 * dashes) > ${DASH_DUTY.toFixed(6)}) discard;
}`,
    );
}

/**
 * The indicator material plus the screen-space stroke, cut into dashes when `dashed`. A subclass, not an
 * `onBeforeCompile` assigned to an instance, because `setLook` clones materials for its looks and `clone()` keeps the
 * class and copied fields but not instance functions.
 */
export class StrokeMaterial extends MeshBasicMaterial {
  /** Set before first render: three reads it only when it builds the program. */
  dashed = false;

  override copy(source: this): this {
    super.copy(source);
    this.dashed = source.dashed;
    return this;
  }

  override onBeforeCompile(shader: WebGLProgramParametersWithUniforms): void {
    shader.vertexShader = strokeVertexShader(shader.vertexShader, this.dashed);
    if (this.dashed) shader.fragmentShader = dashFragmentShader(shader.fragmentShader);
  }

  // three.js keys programs on `onBeforeCompile`'s source by default, which is the same for dashed and solid.
  override customProgramCacheKey(): string {
    return this.dashed ? 'stroke.dashed' : 'stroke';
  }
}

// Unlit so it reads the same in sun and shadow. No depth writes: units and health bars always draw over it.
const indicatorMaterial = new StrokeMaterial({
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
 * Render scales x and z by the tower's range. Flat faint fill and a solid stroke as thick on screen as the health-bar
 * frame, all the way round, at any range and window size.
 */
export function createRangeIndicator(): Mesh {
  return flatIndicator('indicator.range', rangeGeometry);
}

/**
 * `indicator.tile`: flat 1×1 tile outline on the ground with a faint fill, origin at its centre; 1 draw call.
 * Same stroke as `indicator.range`, mitred at the corners.
 */
export function createTileIndicator(): Mesh {
  return flatIndicator('indicator.tile', tileGeometry);
}

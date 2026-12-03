import { BufferGeometry, Color, DodecahedronGeometry, Float32BufferAttribute, Matrix4, Mesh, Vector3, type Object3D } from 'three';
import { PartsMaterial, type ShaderSource } from './merge.ts';
import { PALETTE } from './palette.ts';

/**
 * Height of the lava surface in the crater, in tiles: where an enemy's hop into the crater ends (render's `hop.ts`).
 * Low enough that, from the isometric camera, the near rim hides a grunt standing on it.
 */
export const CRATER_LAVA_HEIGHT = 0.2;
/** Height of the crater's rim, in tiles: where `effect.eruption` throws its lava from. */
export const CRATER_RIM_HEIGHT = 1.9;

const SEGMENTS = 16;

interface Ring {
  readonly radius: number;
  readonly height: number;
  readonly color: number;
  /** How far the lava below lights this ring: 0 none, 1 as bright as the lava. Scaled by the fill. */
  readonly lit: number;
  /** Fraction of `radius` the ring's points may move in or out, for a rough, hand-made silhouette. */
  readonly roughness: number;
  /** Tiles the ring's points may move up or down. */
  readonly bumps: number;
}

/**
 * The cone's cross-section from the foot to the throat. The foot spills onto the 1-tile ring around the 3×3 footprint
 * but stays low there, where lanes end and enemies walk; the rim stands ~1.9 tall, above the tower (~1.4).
 */
const RINGS: readonly Ring[] = [
  { radius: 2.3, height: 0, color: PALETTE.volcanoFoot, lit: 0, roughness: 0.04, bumps: 0 },
  { radius: 1.95, height: 0.14, color: PALETTE.volcanoFoot, lit: 0, roughness: 0.05, bumps: 0.03 },
  { radius: 1.55, height: 0.48, color: PALETTE.volcanoRock, lit: 0, roughness: 0.06, bumps: 0.06 },
  { radius: 1.22, height: 1.02, color: PALETTE.volcanoRock, lit: 0, roughness: 0.06, bumps: 0.08 },
  { radius: 0.98, height: 1.6, color: PALETTE.volcanoRock, lit: 0, roughness: 0.05, bumps: 0.06 },
  { radius: 0.9, height: CRATER_RIM_HEIGHT, color: PALETTE.volcanoAsh, lit: 0, roughness: 0.05, bumps: 0.05 },
  { radius: 0.72, height: 1.86, color: PALETTE.volcanoAsh, lit: 0.08, roughness: 0.04, bumps: 0.04 },
  { radius: 0.55, height: 1.15, color: PALETTE.volcanoDark, lit: 0.4, roughness: 0.05, bumps: 0.05 },
  { radius: 0.42, height: CRATER_LAVA_HEIGHT + 0.03, color: PALETTE.volcanoDark, lit: 1, roughness: 0.04, bumps: 0 },
];
/** The rim: the ring the cone rises to, before the crater's inner wall falls away. */
const RIM = 5;
/** The lava pool reaches this far past the throat, so it tucks under the inner wall. */
const POOL_OVERLAP = 1.1;

/** Lava tongues down the outer slope: the ring segment each runs down, and the ring it stops at. Between the lanes. */
const STREAMS: readonly { readonly segment: number; readonly to: number }[] = [
  { segment: 2, to: 2 },
  { segment: 7, to: 3 },
  { segment: 13, to: 2 },
];
const STREAM_WIDTH_TOP = 0.16;
const STREAM_WIDTH_BOTTOM = 0.07;
/** Lifts a stream off the slope so it never z-fights the rock. */
const STREAM_LIFT = 0.025;

/** Boulders on the foot, squashed to 0.7 of their width, on the diagonals (lanes reach the ring mid-side). */
const BOULDERS: readonly { readonly angle: number; readonly radius: number; readonly size: number }[] = [
  { angle: Math.PI * 0.25, radius: 2.0, size: 0.24 },
  { angle: Math.PI * 0.32, radius: 1.75, size: 0.16 },
  { angle: Math.PI * 0.8, radius: 2.05, size: 0.2 },
  { angle: Math.PI * 1.22, radius: 1.95, size: 0.27 },
  { angle: Math.PI * 1.75, radius: 2.05, size: 0.21 },
  { angle: Math.PI * 1.68, radius: 1.78, size: 0.14 },
];

/** Deterministic noise in -1..1, so every volcano is the same shape. */
function noise(a: number, b: number): number {
  const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453;
  return (s - Math.floor(s)) * 2 - 1;
}

function ringPoint(ringIndex: number, segment: number): Vector3 {
  const ring = RINGS[ringIndex];
  if (ring === undefined) throw new Error(`volcano: no ring ${ringIndex}`);
  const i = segment % SEGMENTS;
  const angle = (i / SEGMENTS) * Math.PI * 2;
  const radius = ring.radius * (1 + ring.roughness * noise(ringIndex, i));
  const height = ring.height + ring.bumps * noise(ringIndex + 17, i);
  return new Vector3(Math.cos(angle) * radius, height, -Math.sin(angle) * radius);
}

interface Vertex {
  readonly position: Vector3;
  readonly color: number;
  readonly molten: number;
  readonly lit: number;
}

class Builder {
  private readonly positions: number[] = [];
  private readonly colors: number[] = [];
  private readonly lava: number[] = [];
  private readonly scratch = new Color();

  triangle(a: Vertex, b: Vertex, c: Vertex): void {
    for (const vertex of [a, b, c]) {
      this.positions.push(vertex.position.x, vertex.position.y, vertex.position.z);
      this.colors.push(...this.scratch.setHex(vertex.color).toArray());
      this.lava.push(vertex.molten, vertex.lit);
    }
  }

  /** `a b c d` counter-clockwise seen from the front. */
  quad(a: Vertex, b: Vertex, c: Vertex, d: Vertex): void {
    this.triangle(a, b, c);
    this.triangle(a, c, d);
  }

  build(): BufferGeometry {
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new Float32BufferAttribute(this.positions, 3));
    geometry.setAttribute('color', new Float32BufferAttribute(this.colors, 3));
    geometry.setAttribute('lava', new Float32BufferAttribute(this.lava, 2));
    geometry.computeVertexNormals();
    geometry.computeBoundingSphere();
    return geometry;
  }
}

function rock(ringIndex: number, segment: number): Vertex {
  const ring = RINGS[ringIndex];
  if (ring === undefined) throw new Error(`volcano: no ring ${ringIndex}`);
  return { position: ringPoint(ringIndex, segment), color: ring.color, molten: 0, lit: ring.lit };
}

function addCone(builder: Builder): void {
  for (let k = 0; k < RINGS.length - 1; k++) {
    for (let i = 0; i < SEGMENTS; i++) {
      builder.quad(rock(k, i), rock(k, i + 1), rock(k + 1, i + 1), rock(k + 1, i));
    }
  }
}

function addPool(builder: Builder): void {
  const throat = RINGS.length - 1;
  const lava = (position: Vector3): Vertex => ({ position, color: PALETTE.lava, molten: 1, lit: 0 });
  const centre = lava(new Vector3(0, CRATER_LAVA_HEIGHT, 0));
  const edge = (i: number): Vertex => {
    const point = ringPoint(throat, i);
    return lava(new Vector3(point.x * POOL_OVERLAP, CRATER_LAVA_HEIGHT, point.z * POOL_OVERLAP));
  };
  for (let i = 0; i < SEGMENTS; i++) builder.triangle(centre, edge(i), edge(i + 1));
}

function addStream(builder: Builder, segment: number, to: number): void {
  const up = new Vector3(0, 1, 0);
  const edge = (k: number): [Vertex, Vertex] => {
    const centre = ringPoint(k, segment);
    const outward = new Vector3(centre.x, 0, centre.z).normalize();
    const side = new Vector3().crossVectors(up, outward);
    const t = (RIM - k) / (RIM - to);
    const half = (STREAM_WIDTH_TOP + (STREAM_WIDTH_BOTTOM - STREAM_WIDTH_TOP) * t) / 2;
    const lifted = centre.clone().addScaledVector(outward, STREAM_LIFT).addScaledVector(up, STREAM_LIFT);
    const vertex = (position: Vector3): Vertex => ({ position, color: PALETTE.lava, molten: 1, lit: 0 });
    return [vertex(lifted.clone().addScaledVector(side, -half)), vertex(lifted.clone().addScaledVector(side, half))];
  };
  for (let k = RIM; k > to; k--) {
    const [topRight, topLeft] = edge(k);
    const [bottomRight, bottomLeft] = edge(k - 1);
    builder.quad(bottomRight, bottomLeft, topLeft, topRight);
  }
}

function addBoulders(builder: Builder): void {
  const source = new DodecahedronGeometry(1, 0);
  const position = source.getAttribute('position');
  for (const [n, { angle, radius, size }] of BOULDERS.entries()) {
    const matrix = new Matrix4()
      .makeTranslation(Math.cos(angle) * radius, size * 0.7, -Math.sin(angle) * radius)
      .multiply(new Matrix4().makeRotationY(n * 1.3))
      .multiply(new Matrix4().makeScale(size, size * 0.7, size));
    for (let i = 0; i < position.count; i += 3) {
      const corner = (j: number): Vertex => ({
        position: new Vector3().fromBufferAttribute(position, i + j).applyMatrix4(matrix),
        color: PALETTE.volcanoDark,
        molten: 0,
        lit: 0,
      });
      builder.triangle(corner(0), corner(1), corner(2));
    }
  }
}

function buildVolcano(): BufferGeometry {
  const builder = new Builder();
  addCone(builder);
  addPool(builder);
  for (const { segment, to } of STREAMS) addStream(builder, segment, to);
  addBoulders(builder);
  return builder.build();
}

const volcanoGeometry = buildVolcano();

/** The lava's colour at fill 0, 0.5 and 1: a dull crust that heats to orange, then to yellow-white as it nears eruption. */
const LAVA_RAMP = [new Color(PALETTE.lavaCool), new Color(PALETTE.lava), new Color(PALETTE.lavaHot)] as const;
/** How bright the throat's walls get, relative to the lava, when it lights them fully. */
const WALL_GLOW = 0.9;

/**
 * Lava colour for a meter `fill` (0..1, clamped) on the `LAVA_RAMP`, written into `out`. Shared by the material and tests.
 */
export function lavaColor(fill: number, out: Color): Color {
  const t = Number.isFinite(fill) ? Math.min(Math.max(fill, 0), 1) * 2 : 0;
  const [cool, mid, hot] = LAVA_RAMP;
  return t <= 1 ? out.lerpColors(cool, mid, t) : out.lerpColors(mid, hot, t - 1);
}

/**
 * `PartsMaterial` with lava: the `lava` attribute's x marks molten surfaces, drawn unlit in the `lavaGlow` colour, and
 * its y how far the lava lights a rock surface, added on top. `setVolcanoFill` changes only that one uniform.
 */
export class VolcanoMaterial extends PartsMaterial {
  private readonly glowUniform = { value: lavaColor(0, new Color()) };
  private fillValue = 0;

  get fill(): number {
    return this.fillValue;
  }

  set fill(value: number) {
    const clamped = Number.isFinite(value) ? Math.min(Math.max(value, 0), 1) : 0;
    if (clamped === this.fillValue) return;
    this.fillValue = clamped;
    lavaColor(clamped, this.glowUniform.value);
  }

  override copy(source: VolcanoMaterial): this {
    super.copy(source);
    this.fill = source.fill;
    return this;
  }

  override onBeforeCompile(shader: ShaderSource): void {
    super.onBeforeCompile(shader);
    shader.uniforms.lavaGlow = this.glowUniform;
    shader.vertexShader = patch(
      patch(shader.vertexShader, '#include <common>', '#include <common>\nattribute vec2 lava;\nvarying vec2 vLava;'),
      '#include <begin_vertex>',
      '#include <begin_vertex>\n\tvLava = lava;',
    );
    shader.fragmentShader = patch(
      patch(shader.fragmentShader, '#include <common>', '#include <common>\nuniform vec3 lavaGlow;\nvarying vec2 vLava;'),
      '#include <opaque_fragment>',
      `outgoingLight = mix( outgoingLight, lavaGlow, vLava.x ) + lavaGlow * vLava.y * ${WALL_GLOW.toFixed(2)};\n#include <opaque_fragment>`,
    );
  }
}

/** Inserts at `anchor`, and fails loudly if three's shader no longer has it, rather than drawing a volcano with no lava. */
function patch(source: string, anchor: string, replacement: string): string {
  if (!source.includes(anchor)) throw new Error(`VolcanoMaterial: shader has no '${anchor}'`);
  return source.replace(anchor, replacement);
}

/**
 * `volcano.crater`: a squat basalt cone on a 3×3-tile footprint, its foot spilling onto the 1-tile ring (~4.6 tiles
 * across, inside 5×5), with a rim ~1.9 tall around a crater whose lava pool sits at `CRATER_LAVA_HEIGHT`. Three lava
 * tongues run down the slope and boulders sit on the foot, all on the diagonals so the lanes' ends on the ring stay
 * clear. The lava, the tongues and the throat's walls glow with the meter through `setVolcanoFill`.
 *
 * One merged, vertex-coloured mesh with no named parts, casting and receiving shadows: two draw calls. Geometry is
 * shared; each volcano has its own material, so its fill is its own.
 */
export function createVolcano(): Mesh {
  const volcano = new Mesh(volcanoGeometry, new VolcanoMaterial());
  volcano.name = 'volcano.crater';
  volcano.castShadow = true;
  volcano.receiveShadow = true;
  return volcano;
}

/**
 * Sets how close a volcano from `createModel('volcano.crater')` is to erupting: `ratio` 0 (just erupted) to 1 (about
 * to), clamped. The lava brightens from a dull crust to orange to yellow-white. Changes one uniform, never a material
 * or a program, so render can call it every frame. Any other object is left alone.
 */
export function setVolcanoFill(object: Object3D, ratio: number): void {
  if (object instanceof Mesh && object.material instanceof VolcanoMaterial) object.material.fill = ratio;
}

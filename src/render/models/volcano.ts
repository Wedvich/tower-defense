import { BufferGeometry, Color, DodecahedronGeometry, Float32BufferAttribute, Matrix4, Mesh, Vector3, type Object3D } from 'three';
import { PartsMaterial, type ShaderSource } from './merge.ts';
import { PALETTE } from './palette.ts';

/**
 * Height of the lava surface in the crater, in tiles: where an enemy's hop into the crater ends (render's `hop.ts`).
 * Low enough that, from the isometric camera, the near rim hides a grunt or a brute standing on it. It can't go lower:
 * the ground plane at y = 0 would cover the pool.
 */
export const CRATER_LAVA_HEIGHT = 0.2;
/**
 * Height of the crater's rim, in tiles: where `effect.eruption` throws its lava from, and what a hop into the crater
 * has to clear. Tall enough over `CRATER_LAVA_HEIGHT` that a brute (~1.2 tall) on the lava is hidden.
 */
export const CRATER_RIM_HEIGHT = 2.2;

const SEGMENTS = 16;
/** Ring segments where lanes reach the ring: mid-side on each side (E, N, W, S), so the foot is worn flat there. */
const LANE_SEGMENTS: ReadonlySet<number> = new Set([0, 4, 8, 12]);
/** Height of the foot's second ring where a lane meets it, so enemies on the ring don't sink into the rock. */
const LANE_NOTCH_HEIGHT = 0.03;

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
 * but stays low there, where lanes end and enemies walk; its outer edge is scorched earth, so it fades into the grass.
 * The rim stands 2.2 tall, well above the tower (~1.4), around a narrow throat: deep enough to swallow a brute.
 */
const RINGS: readonly Ring[] = [
  { radius: 2.3, height: 0, color: PALETTE.volcanoScorch, lit: 0, roughness: 0.04, bumps: 0 },
  { radius: 1.95, height: 0.12, color: PALETTE.volcanoFoot, lit: 0, roughness: 0.05, bumps: 0.03 },
  { radius: 1.55, height: 0.5, color: PALETTE.volcanoRock, lit: 0, roughness: 0.06, bumps: 0.06 },
  { radius: 1.2, height: 1.12, color: PALETTE.volcanoRock, lit: 0, roughness: 0.06, bumps: 0.08 },
  { radius: 0.95, height: 1.78, color: PALETTE.volcanoRock, lit: 0, roughness: 0.05, bumps: 0.06 },
  { radius: 0.84, height: CRATER_RIM_HEIGHT, color: PALETTE.volcanoAsh, lit: 0.05, roughness: 0.05, bumps: 0.04 },
  { radius: 0.66, height: 2.14, color: PALETTE.volcanoAsh, lit: 0.18, roughness: 0.04, bumps: 0.03 },
  { radius: 0.5, height: 1.3, color: PALETTE.volcanoDark, lit: 0.5, roughness: 0.05, bumps: 0.05 },
  { radius: 0.42, height: CRATER_LAVA_HEIGHT + 0.03, color: PALETTE.volcanoDark, lit: 1, roughness: 0.04, bumps: 0 },
];
/** The rim: the ring the cone rises to, before the crater's inner wall falls away. */
const RIM = 5;
/** The lava pool reaches this far past the throat, so it tucks under the inner wall. */
const POOL_OVERLAP = 1.1;

/**
 * Lava tongues down the outer slope: the ring segment each runs down, the ring it stops at, and the fill at which it
 * starts to flow. Each runs further down as the meter fills and reaches its end at a full meter, so the slope reads as
 * the meter; past the flow the tongue is cooled crust. The first three face the default camera (segment 14), clear of
 * its silhouette, where a tongue would read as an outline; none ends where a lane meets the foot.
 */
const STREAMS: readonly { readonly segment: number; readonly to: number; readonly from: number }[] = [
  { segment: 14, to: 1, from: 0 },
  { segment: 11, to: 2, from: 0.2 },
  { segment: 1, to: 2, from: 0.4 },
  { segment: 6, to: 2, from: 0.6 },
];
const STREAM_WIDTH_TOP = 0.17;
const STREAM_WIDTH_BOTTOM = 0.08;
/** Lifts a stream off the slope so it never z-fights the rock. */
const STREAM_LIFT = 0.025;
/** `reach` of surfaces that are molten at any fill: the pool. */
const ALWAYS = -1;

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
  const notched = ringIndex === 1 && LANE_SEGMENTS.has(i);
  const height = notched ? LANE_NOTCH_HEIGHT : ring.height + ring.bumps * noise(ringIndex + 17, i);
  return new Vector3(Math.cos(angle) * radius, height, -Math.sin(angle) * radius);
}

interface Vertex {
  readonly position: Vector3;
  readonly color: number;
  readonly molten: number;
  readonly lit: number;
  /** The fill (0..1) from which a molten point flows; `ALWAYS` for the pool. Ignored where `molten` is 0. */
  readonly reach: number;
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
      this.lava.push(vertex.molten, vertex.lit, vertex.reach);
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
    geometry.setAttribute('lava', new Float32BufferAttribute(this.lava, 3));
    geometry.computeVertexNormals();
    geometry.computeBoundingSphere();
    return geometry;
  }
}

function rock(ringIndex: number, segment: number): Vertex {
  const ring = RINGS[ringIndex];
  if (ring === undefined) throw new Error(`volcano: no ring ${ringIndex}`);
  return { position: ringPoint(ringIndex, segment), color: ring.color, molten: 0, lit: ring.lit, reach: ALWAYS };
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
  const lava = (position: Vector3): Vertex => ({ position, color: PALETTE.lava, molten: 1, lit: 0, reach: ALWAYS });
  const centre = lava(new Vector3(0, CRATER_LAVA_HEIGHT, 0));
  const edge = (i: number): Vertex => {
    const point = ringPoint(throat, i);
    return lava(new Vector3(point.x * POOL_OVERLAP, CRATER_LAVA_HEIGHT, point.z * POOL_OVERLAP));
  };
  for (let i = 0; i < SEGMENTS; i++) builder.triangle(centre, edge(i), edge(i + 1));
}

function addStream(builder: Builder, segment: number, to: number, from: number): void {
  const up = new Vector3(0, 1, 0);
  const edge = (k: number): [Vertex, Vertex] => {
    const centre = ringPoint(k, segment);
    const outward = new Vector3(centre.x, 0, centre.z).normalize();
    const side = new Vector3().crossVectors(up, outward);
    const t = (RIM - k) / (RIM - to);
    const half = (STREAM_WIDTH_TOP + (STREAM_WIDTH_BOTTOM - STREAM_WIDTH_TOP) * t) / 2;
    const lifted = centre.clone().addScaledVector(outward, STREAM_LIFT).addScaledVector(up, STREAM_LIFT);
    const reach = from + (1 - from) * t;
    const vertex = (position: Vector3): Vertex => ({ position, color: PALETTE.volcanoDark, molten: 1, lit: 0, reach });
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
        reach: ALWAYS,
      });
      builder.triangle(corner(0), corner(1), corner(2));
    }
  }
}

function buildVolcano(): BufferGeometry {
  const builder = new Builder();
  addCone(builder);
  addPool(builder);
  for (const { segment, to, from } of STREAMS) addStream(builder, segment, to, from);
  addBoulders(builder);
  return builder.build();
}

const volcanoGeometry = buildVolcano();

/** The farthest any vertex reaches from the centre across the ground. */
function footRadius(geometry: BufferGeometry): number {
  const position = geometry.getAttribute('position');
  let radius = 0;
  for (let i = 0; i < position.count; i++) radius = Math.max(radius, Math.hypot(position.getX(i), position.getZ(i)));
  return radius;
}

/**
 * How far the cone's foot reaches from the crater's centre, in tiles: measured from the built model (rough foot ring
 * and boulders included), so it can't drift from the shape. Anything meant to land on the ground around the volcano,
 * like `effect.eruption`'s bombs, lands past it.
 */
export const CRATER_FOOT_RADIUS = footRadius(volcanoGeometry);

/** The lava's colour at fill 0, 0.5 and 1: a dull crust that heats to orange, then to yellow-white as it nears eruption. */
const LAVA_RAMP = [new Color(PALETTE.lavaCool), new Color(PALETTE.lava), new Color(PALETTE.lavaHot)] as const;
/** How bright the throat's walls get, relative to the lava, when it lights them fully: at fill 0 and at fill 1. */
const WALL_GLOW_EMPTY = 0.5;
const WALL_GLOW_FULL = 1.3;
/** Fill over which a stream's flow front fades from crust to molten, so it advances smoothly, not in steps. */
const FLOW_EDGE = 0.06;

/**
 * Lava colour for a meter `fill` (0..1, clamped) on the `LAVA_RAMP`, written into `out`. Shared by the material and tests.
 */
export function lavaColor(fill: number, out: Color): Color {
  const t = clampFill(fill) * 2;
  const [cool, mid, hot] = LAVA_RAMP;
  return t <= 1 ? out.lerpColors(cool, mid, t) : out.lerpColors(mid, hot, t - 1);
}

function clampFill(fill: number): number {
  return Number.isFinite(fill) ? Math.min(Math.max(fill, 0), 1) : 0;
}

/**
 * `PartsMaterial` with lava. The `lava` attribute's x marks molten surfaces, drawn unlit in the `lavaGlow` colour once
 * the fill passes their `reach` (z); y is how far the lava lights a rock surface, added on top and stronger the fuller
 * the meter. `setVolcanoFill` changes only the two uniforms.
 */
export class VolcanoMaterial extends PartsMaterial {
  private readonly glowUniform = { value: lavaColor(0, new Color()) };
  private readonly fillUniform = { value: 0 };

  get fill(): number {
    return this.fillUniform.value;
  }

  set fill(value: number) {
    const clamped = clampFill(value);
    if (clamped === this.fillUniform.value) return;
    this.fillUniform.value = clamped;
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
    shader.uniforms.lavaFill = this.fillUniform;
    shader.vertexShader = patch(
      patch(shader.vertexShader, '#include <common>', '#include <common>\nattribute vec3 lava;\nvarying vec3 vLava;'),
      '#include <begin_vertex>',
      '#include <begin_vertex>\n\tvLava = lava;',
    );
    shader.fragmentShader = patch(
      patch(
        shader.fragmentShader,
        '#include <common>',
        '#include <common>\nuniform vec3 lavaGlow;\nuniform float lavaFill;\nvarying vec3 vLava;',
      ),
      '#include <opaque_fragment>',
      [
        `float flow = vLava.x * smoothstep( vLava.z - ${FLOW_EDGE.toFixed(2)}, vLava.z, lavaFill );`,
        `float wallGlow = mix( ${WALL_GLOW_EMPTY.toFixed(2)}, ${WALL_GLOW_FULL.toFixed(2)}, lavaFill );`,
        'outgoingLight = mix( outgoingLight, lavaGlow, flow ) + lavaGlow * vLava.y * wallGlow;',
        '#include <opaque_fragment>',
      ].join('\n'),
    );
  }
}

/** Inserts at `anchor`, and fails loudly if three's shader no longer has it, rather than drawing a volcano with no lava. */
function patch(source: string, anchor: string, replacement: string): string {
  if (!source.includes(anchor)) throw new Error(`VolcanoMaterial: shader has no '${anchor}'`);
  return source.replace(anchor, replacement);
}

/**
 * `volcano.crater`: a basalt cone on a 3×3-tile footprint, its scorched foot spilling onto the 1-tile ring (~4.6
 * tiles across, inside 5×5) and worn flat where the lanes arrive mid-side. Its rim stands `CRATER_RIM_HEIGHT` (2.2)
 * around a narrow crater whose lava pool sits at `CRATER_LAVA_HEIGHT`, deep enough to hide a brute. Four lava tongues
 * run down the slope, clear of where the lanes arrive, with boulders on the foot.
 *
 * The meter shows twice through `setVolcanoFill`: the lava and the throat's walls heat from crust to orange to
 * yellow-white, and the tongues flow further down the slope (more of them as it fills) until they reach the foot at a
 * full meter. After an eruption they cool back to crust.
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
 * to), clamped. The lava brightens from a dull crust to orange to yellow-white, and its tongues run further down the
 * slope. Changes two uniforms, never a material or a program, so render can call it every frame. Any other object is
 * left alone.
 */
export function setVolcanoFill(object: Object3D, ratio: number): void {
  if (isVolcano(object)) object.material.fill = ratio;
}

/** Whether `object` is a volcano from `createModel('volcano.crater')`, wherever render puts it and whatever it names it. */
export function isVolcano(object: Object3D): object is Mesh<BufferGeometry, VolcanoMaterial> {
  return object instanceof Mesh && object.material instanceof VolcanoMaterial;
}

import {
  type Camera,
  BufferGeometry,
  ClampToEdgeWrapping,
  Color,
  DataTexture,
  Float32BufferAttribute,
  Group,
  LinearFilter,
  Mesh,
  RedFormat,
  ShaderMaterial,
  UnsignedByteType,
  Vector2,
  Vector3,
} from 'three';
import { TICK_RATE, type GameEvent, type MapRegion, type Point } from '../sim/index.ts';
import { toScene } from './coords.ts';
import { FogDots } from './fogDots.ts';
import { FOG_LOOK } from './models/index.ts';
import { groundAtNdc } from './pick.ts';

/** Game ticks an unlocked region's fog takes to clear: 1 s, on game time like effects. */
export const REVEAL_TICKS = TICK_RATE;

/**
 * Reach in whole tiles of the ramp baked into the mask: at least `FOG_LOOK.gradientWidth`, and whole so a straight
 * border's ramp runs corner to corner and bilinear sampling reproduces it exactly.
 */
const RAMP_TILES = Math.max(1, Math.ceil(FOG_LOOK.gradientWidth));

/**
 * The mask value where the fade reaches clear: the cover is `smoothstep(COVER_EDGE, 1, mask)`, so it falls from 1 on
 * locked ground to 0 at `FOG_LOOK.gradientWidth` tiles into the unlocked side. Shared by the shader and `fogCover`.
 */
export const COVER_EDGE = 1 - FOG_LOOK.gradientWidth / RAMP_TILES;

/** Cover from which an enemy isn't drawn at all: no slot, no bar, nothing to hover. `fogFade` is 0 from here on. */
export const FOG_HIDE = 0.98;

/**
 * How much of an enemy shows at fog cover `cover`, in [0, 1], multiplied into its spawn fade: 1 where clear, falling
 * with the fog's own opacity to exactly 0 at `FOG_HIDE`, so hiding it there pops nothing. Not `1 − cover`, which is
 * still 0.02 there: an enemy drawn as its own object blends that in as a faint trace, which hiding would pop (#457).
 */
export function fogFade(cover: number): number {
  return Math.max(0, 1 - cover / FOG_HIDE);
}

/** Texel `i` of the mask holds corner `i`, so the shader samples half a texel in. Shared by the shader and `fogCover`. */
const MASK_OFFSET = 0.5;

/**
 * Lifts the fog a hair off the ground in depth only, so it wins against the unlocked ground it fades over without
 * floating above it in the picture.
 */
const DEPTH_OFFSET = -1;

/**
 * The fog mask: one texel per tile corner, `(mapWidth + 1) × (mapHeight + 1)`. A corner on or in a locked region
 * holds 1; outside, the value falls linearly to 0 over `RAMP_TILES` tiles from the nearest locked region. Distance is
 * linear along a straight border, so a bilinear sample between corners is exact there. Row-major, `y * width + x`.
 */
export interface FogMask {
  readonly width: number;
  readonly height: number;
  readonly texels: Uint8Array;
}

/** A region as the fog sees it: `clear` is 0 while locked, 1 once unlocked, and in between while its fog fades. */
export interface FogRegion extends MapRegion {
  readonly clear: number;
}

function distanceToRegion(region: MapRegion, x: number, y: number): number {
  const dx = Math.max(region.x - x, 0, x - (region.x + region.size));
  const dy = Math.max(region.y - y, 0, y - (region.y + region.size));
  return Math.hypot(dx, dy);
}

/**
 * Bakes the mask from the regions' bounds and clearness, into `out` when it has the right size. O(corners × regions),
 * run on change and on each frame of a reveal. A fading region's value drops from 1 towards `COVER_EDGE` as it
 * clears, which takes its cover and its band to 0 together and leaves nothing to pop once it is dropped.
 */
export function bakeFogMask(mapWidth: number, mapHeight: number, regions: readonly FogRegion[], out?: FogMask): FogMask {
  const width = mapWidth + 1;
  const height = mapHeight + 1;
  const texels = out?.width === width && out.height === height ? out.texels : new Uint8Array(width * height);
  const fogged = regions.filter((region) => region.clear < 1);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let value = 0;
      for (const region of fogged) {
        const ramp = Math.max(0, 1 - distanceToRegion(region, x, y) / RAMP_TILES);
        const locked = 1 - (1 - COVER_EDGE) * region.clear;
        value = Math.max(value, locked * ramp);
      }
      texels[y * width + x] = Math.round(value * 255);
    }
  }
  return { width, height, texels };
}

function texel(mask: FogMask, x: number, y: number): number {
  const cx = Math.min(Math.max(x, 0), mask.width - 1);
  const cy = Math.min(Math.max(y, 0), mask.height - 1);
  return (mask.texels[cy * mask.width + cx] ?? 0) / 255;
}

function smoothstep(edge0: number, edge1: number, value: number): number {
  const t = Math.min(Math.max((value - edge0) / (edge1 - edge0), 0), 1);
  return t * t * (3 - 2 * t);
}

/**
 * How fogged the ground point `(x, y)` is, 0 (clear) to 1 (full fog): `COVER_GLSL` on the CPU. The shader samples the
 * mask at `(ground + MASK_OFFSET) / maskSize` through `LinearFilter` and `ClampToEdgeWrapping`, which puts texel
 * coordinate `x` on corner `x`, so this is a clamped bilinear blend of the four corners around the point, then
 * `smoothstep` from `COVER_EDGE`.
 */
export function fogCover(mask: FogMask, x: number, y: number): number {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = x - x0;
  const fy = y - y0;
  const top = texel(mask, x0, y0) * (1 - fx) + texel(mask, x0 + 1, y0) * fx;
  const bottom = texel(mask, x0, y0 + 1) * (1 - fx) + texel(mask, x0 + 1, y0 + 1) * fx;
  return smoothstep(COVER_EDGE, 1, top * (1 - fy) + bottom * fy);
}

/** The shader's cover at sim ground point `ground` (Three's x, z; see `toScene`). `fogCover` is the same on the CPU. */
export const COVER_GLSL = `smoothstep(coverEdge, 1.0, texture2D(tMask, (ground + ${MASK_OFFSET.toFixed(1)}) / maskSize).r)`;

const FOG_VERTEX = /* glsl */ `
varying vec2 vGround;
void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vGround = world.xz;
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

/**
 * Fog colour, as opaque as the cover. Nothing on locked ground is drawn, so under full cover there is only background
 * and the hidden enemies' dots (`FogDots`).
 */
export const FOG_FRAGMENT = /* glsl */ `
uniform sampler2D tMask;
uniform vec2 maskSize;
uniform float coverEdge;
uniform vec3 fogColor;
varying vec2 vGround;
void main() {
  vec2 ground = vGround;
  float cover = ${COVER_GLSL};
  gl_FragColor = vec4(fogColor, cover);
  #include <colorspace_fragment>
}
`;

/**
 * The fog as ordinary scene geometry (docs/architecture/rendering.md, "Fog is flat scene geometry over locked
 * ground"): one mesh per region that isn't fully clear, lying on the ground over the region and over the unlocked tiles
 * its fade reaches. `cull` shows only the meshes whose ground the view covers, so a view with no fog in it draws none,
 * and each fogged region in view costs one draw call. All of them share one material and the mask.
 */
export class FogLayer {
  /** Add to the scene once; holds the regions' meshes. */
  readonly object = new Group();
  private readonly uniforms: {
    readonly tMask: { value: DataTexture };
    readonly maskSize: { value: Vector2 };
    readonly coverEdge: { value: number };
    readonly fogColor: { value: Color };
  };
  readonly material: ShaderMaterial;
  private mask: FogMask = { width: 1, height: 1, texels: new Uint8Array([0]) };
  /** The hidden enemies' dots: add `dots.object` to the scene too. */
  readonly dots = new FogDots();
  /** The fogged regions' bounds, joined, so the meshes are rebuilt only when that set changes. */
  private meshKey = '';

  constructor() {
    this.object.name = 'fog';
    this.uniforms = {
      tMask: { value: maskTexture(this.mask) },
      maskSize: { value: new Vector2(1, 1) },
      coverEdge: { value: COVER_EDGE },
      fogColor: { value: new Color(FOG_LOOK.color) },
    };
    this.material = new ShaderMaterial({
      name: 'fog',
      vertexShader: FOG_VERTEX,
      fragmentShader: FOG_FRAGMENT,
      uniforms: this.uniforms,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: DEPTH_OFFSET,
      polygonOffsetUnits: DEPTH_OFFSET,
    });
  }

  /** `fogCover` at sim ground point `(x, y)` on the mask drawn last: 0 until the first `update`. */
  cover(x: number, y: number): number {
    return fogCover(this.mask, x, y);
  }

  /** Starts a frame's dots: none until `hidden`. Before the enemies are synced. */
  beginDots(): void {
    this.dots.begin();
  }

  /**
   * Records an enemy hidden in the fog at sim ground point `(x, y)` (`fogFade` 0, so not drawn): it gets a dot this
   * frame. Only hidden enemies: a drawn one never has a dot too.
   */
  hidden(x: number, y: number): void {
    this.dots.add(x, y);
  }

  /** Ends a frame's dots: draws one per enemy reported since `beginDots`, in one draw call, or none. */
  endDots(): void {
    this.dots.end();
  }

  /** Re-bakes the mask and uploads it, and rebuilds the meshes when the set of fogged regions changed. */
  update(mapWidth: number, mapHeight: number, regions: readonly FogRegion[]): void {
    const previous = this.mask;
    this.mask = bakeFogMask(mapWidth, mapHeight, regions, previous);
    if (this.mask.texels === previous.texels) {
      this.uniforms.tMask.value.needsUpdate = true;
    } else {
      // Three allocates a texture's storage once, so a new size needs a new texture.
      this.uniforms.tMask.value.dispose();
      this.uniforms.tMask.value = maskTexture(this.mask);
      this.uniforms.maskSize.value.set(this.mask.width, this.mask.height);
    }
    const key = regions.map((region) => (region.clear < 1 ? `${region.x},${region.y},${region.size}` : '')).join(';');
    if (key === this.meshKey) return;
    this.meshKey = key;
    this.clearMeshes();
    for (const [index, geometry] of fogGeometries(mapWidth, mapHeight, regions)) {
      const mesh = new Mesh(geometry, this.material);
      mesh.name = `fog.region.${index}`;
      // First among the see-through draws, so effects and markers over the fade draw over it, not under.
      mesh.renderOrder = -2;
      // `cull` does it exactly: a bounding sphere round a flat region reaches far past it on screen.
      mesh.frustumCulled = false;
      geometry.computeBoundingBox();
      this.object.add(mesh);
    }
  }

  /**
   * Shows each mesh only if its ground rectangle meets the ground `camera` sees. The meshes lie flat, so this is exact
   * where a frustum test of their bounding spheres would still draw regions well off screen.
   */
  cull(camera: Camera): void {
    for (let i = 0; i < VIEW_CORNERS.length; i++) {
      const [x, y] = VIEW_CORNERS[i] ?? VIEW_CORNERS[0];
      VIEW[i] = groundAtNdc(camera, x, y);
    }
    for (const child of this.object.children) {
      if (!(child instanceof Mesh)) continue;
      const box = child.geometry.boundingBox;
      if (box === null) {
        child.visible = true;
        continue;
      }
      RECT_MIN.x = box.min.x;
      RECT_MIN.y = box.min.z;
      RECT_MAX.x = box.max.x;
      RECT_MAX.y = box.max.z;
      child.visible = overlapsRect(VIEW, RECT_MIN, RECT_MAX);
    }
  }

  private clearMeshes(): void {
    for (const child of [...this.object.children]) {
      if (child instanceof Mesh) child.geometry.dispose();
      this.object.remove(child);
    }
  }

  dispose(): void {
    this.clearMeshes();
    this.uniforms.tMask.value.dispose();
    this.material.dispose();
    this.dots.dispose();
  }
}

/** The screen's corners in normalized device coordinates, in order round the edge. */
const VIEW_CORNERS = [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const;

/** `cull`'s scratch, reused every frame: the view's ground outline and the rectangle it tests. */
const VIEW: (Point | null)[] = VIEW_CORNERS.map(() => null);
const RECT_MIN = { x: 0, y: 0 };
const RECT_MAX = { x: 0, y: 0 };

/** `overlapsRect`'s scratch: the rectangle's corners, the axis tested, and each side's span along it. */
interface Corner {
  x: number;
  y: number;
}
const RECT: readonly [Corner, Corner, Corner, Corner] = [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }];
const AXIS = { x: 0, y: 0 };
const SPAN_A = { min: 0, max: 0 };
const SPAN_B = { min: 0, max: 0 };

/** The span of `points` along `AXIS`, into `out`. Null points are skipped. */
function span(points: readonly (Point | null)[], out: { min: number; max: number }): { min: number; max: number } {
  out.min = Infinity;
  out.max = -Infinity;
  for (let i = 0; i < points.length; i++) {
    const point = points[i];
    if (point === undefined || point === null) continue;
    const value = point.x * AXIS.x + point.y * AXIS.y;
    if (value < out.min) out.min = value;
    if (value > out.max) out.max = value;
  }
  return out;
}

/** Whether `polygon` and `RECT` are apart along axis `(x, y)`. */
function apart(polygon: readonly (Point | null)[], x: number, y: number): boolean {
  AXIS.x = x;
  AXIS.y = y;
  const a = span(polygon, SPAN_A);
  const b = span(RECT, SPAN_B);
  return a.max <= b.min || b.max <= a.min;
}

/**
 * Whether convex ground polygon `polygon` (corners in order) meets the rectangle `min`–`max`, by separating axes: the
 * rectangle's two and each polygon edge's normal. A missing corner (a ray that never meets the ground) counts as
 * meeting everything. Allocates nothing: `cull` runs it per fog mesh every frame.
 */
export function overlapsRect(polygon: readonly (Point | null)[], min: Point, max: Point): boolean {
  if (polygon.includes(null)) return true;
  const [a, b, c, d] = RECT;
  a.x = min.x;
  a.y = min.y;
  b.x = max.x;
  b.y = min.y;
  c.x = max.x;
  c.y = max.y;
  d.x = min.x;
  d.y = max.y;
  if (apart(polygon, 1, 0) || apart(polygon, 0, 1)) return false;
  for (let i = 0; i < polygon.length; i++) {
    const corner = polygon[i];
    const next = polygon[(i + 1) % polygon.length];
    if (corner === undefined || corner === null || next === undefined || next === null) continue;
    if (apart(polygon, corner.y - next.y, next.x - corner.x)) return false;
  }
  return true;
}

/** One ground quad, `[x0, x1] × [y0, y1]` in sim tiles, wound counter-clockwise seen from above. */
function pushQuad(positions: number[], x0: number, y0: number, x1: number, y1: number): void {
  const corner = new Vector3();
  for (const [x, y] of [[x0, y0], [x0, y1], [x1, y1], [x0, y0], [x1, y1], [x1, y0]] as const) {
    positions.push(...toScene(x, y, 0, corner).toArray());
  }
}

/**
 * The fog's ground geometry, per fogged region by index: the region's own square, plus each tile outside every fogged
 * region that its fade reaches into (closer than `FOG_LOOK.gradientWidth`). A tile the fade of several regions reaches
 * goes to the first of them, so no point is covered twice and the see-through fade is never blended twice.
 */
export function fogGeometries(mapWidth: number, mapHeight: number, regions: readonly FogRegion[]): Map<number, BufferGeometry> {
  const fogged = [...regions.entries()].filter(([, region]) => region.clear < 1);
  const positions = new Map<number, number[]>(fogged.map(([index]) => [index, []]));
  for (const [index, { x, y, size }] of fogged) {
    pushQuad(positions.get(index) ?? [], x, y, x + size, y + size);
  }
  const inFogged = (tx: number, ty: number): boolean =>
    fogged.some(([, r]) => tx >= r.x && tx < r.x + r.size && ty >= r.y && ty < r.y + r.size);
  for (let ty = 0; ty < mapHeight; ty++) {
    for (let tx = 0; tx < mapWidth; tx++) {
      if (inFogged(tx, ty)) continue;
      const tile = { x: tx, y: ty, size: 1 };
      const owner = fogged.find(([, region]) => tileGap(tile, region) < FOG_LOOK.gradientWidth);
      if (owner !== undefined) pushQuad(positions.get(owner[0]) ?? [], tx, ty, tx + 1, ty + 1);
    }
  }
  const geometries = new Map<number, BufferGeometry>();
  for (const [index, list] of positions) {
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new Float32BufferAttribute(list, 3));
    geometry.computeBoundingSphere();
    geometries.set(index, geometry);
  }
  return geometries;
}

/** Shortest distance between two axis-aligned squares, 0 when they touch. */
function tileGap(a: MapRegion, b: MapRegion): number {
  const dx = Math.max(b.x - (a.x + a.size), 0, a.x - (b.x + b.size));
  const dy = Math.max(b.y - (a.y + a.size), 0, a.y - (b.y + b.size));
  return Math.hypot(dx, dy);
}

/** The mask as a texture: bilinear, clamped at the edges, one red byte per texel. */
export function maskTexture(mask: FogMask): DataTexture {
  const texture = new DataTexture(mask.texels, mask.width, mask.height, RedFormat, UnsignedByteType);
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearFilter;
  texture.wrapS = ClampToEdgeWrapping;
  texture.wrapT = ClampToEdgeWrapping;
  texture.needsUpdate = true;
  return texture;
}

/** What `FogReveal` needs of a region: its bounds and whether the sim has unlocked it. */
export interface RegionState extends MapRegion {
  readonly unlocked: boolean;
}

/**
 * Each region's clearness over game time: an unlocked region fades from fog to clear over `REVEAL_TICKS` after its
 * `regionUnlocked`, holding while paused and speeding up at ×2 and ×4. Render state only.
 */
export class FogReveal {
  /** Fading regions, by index, to the tick they were unlocked on. */
  private readonly started = new Map<number, number>();
  private dirty = true;
  private lastTicks: number | undefined;

  /** A new world: every region as the sim has it, with no fade running. */
  reset(): void {
    this.started.clear();
    this.dirty = true;
    this.lastTicks = undefined;
  }

  handle(events: readonly GameEvent[]): void {
    for (const event of events) {
      if (event.type !== 'regionUnlocked') continue;
      this.started.set(event.region, event.tick);
      this.dirty = true;
    }
  }

  /** Whether the mask drawn last frame is out of date at `gameTicks`. */
  changed(gameTicks: number): boolean {
    return this.dirty || (this.started.size > 0 && gameTicks !== this.lastTicks);
  }

  /** Every region with its clearness at `gameTicks`. Drops the fades that have finished. */
  regions(source: readonly RegionState[], gameTicks: number): FogRegion[] {
    this.dirty = false;
    this.lastTicks = gameTicks;
    return source.map(({ x, y, size, unlocked }, index) => {
      const tick = this.started.get(index);
      if (!unlocked) return { x, y, size, clear: 0 };
      if (tick === undefined) return { x, y, size, clear: 1 };
      const clear = Math.min(Math.max((gameTicks - tick) / REVEAL_TICKS, 0), 1);
      if (clear >= 1) this.started.delete(index);
      return { x, y, size, clear };
    });
  }
}

import {
  BackSide,
  BufferGeometry,
  Color,
  Float32BufferAttribute,
  Line,
  Mesh,
  Points,
  ShaderMaterial,
  Vector2,
  Vector3,
  type Material,
  type Object3D,
} from 'three';
import type { StatusKind } from '../../sim/index.ts';
import { markFadeOverlay, withoutSpawnFade } from './fade.ts';
import { StrokeMaterial } from './indicators.ts';
import { PartsMaterial } from './merge.ts';
import { PALETTE } from './palette.ts';

export type Look = 'none' | 'hover' | 'selected' | 'ghost' | 'blocked' | 'upgrade';

/** Outline width in CSS pixels, at any zoom. */
const OUTLINE_WIDTH = 3;
/** Hover: how far each part's colour is added back as emissive light. */
const HOVER_LIFT = 0.45;
/** Unlit materials have no emissive; hover blends them this far toward white instead. */
const HOVER_UNLIT_LIFT = 0.3;
const GHOST_OPACITY = 0.45;
/** How far a ghost's colours blend toward `lookGhost`, so a ghost reads as not-yet-real. */
const GHOST_TINT = 0.35;
/** How far a blocked ghost's colours blend toward `lookBlocked`. */
const BLOCKED_TINT = 0.7;

type Drawable = Mesh | Line | Points;
type VariantLook = Exclude<Look, 'none' | 'selected'>;

interface Original {
  readonly drawable: Drawable;
  readonly material: Material | Material[];
  readonly castShadow: boolean;
  readonly receiveShadow: boolean;
}

interface Applied {
  readonly look: Exclude<Look, 'none'>;
  readonly originals: readonly Original[];
  readonly hulls: readonly Mesh[];
}

const applied = new WeakMap<Object3D, Applied>();
const variants = new WeakMap<Material, Map<VariantLook, Material>>();
const hullGeometries = new WeakMap<BufferGeometry, BufferGeometry>();
const hulls = new WeakMap<Mesh, Mesh>();

const white = new Color(0xffffff);
const ghostTint = new Color(PALETTE.lookGhost);
const blockedTint = new Color(PALETTE.lookBlocked);
const upgradeTint = new Color(PALETTE.lookUpgrade);

/** A status's tint on an enemy: each body part's colour mixes towards `color` by `amount`, in [0, 1] (0 = untinted). */
export interface StatusTint {
  readonly color: number;
  readonly amount: number;
}

/**
 * Each status's tint on an enemy, for `setStatusTint` and the instanced parts' `INSTANCE_TINT` alike. Key order is
 * precedence: when two statuses are active, plumbing shows the first.
 */
export const STATUS_TINT = {
  // Strong: the mix is in linear light, where a purple brute's blue survives a part-way mix and reads grey-olive on grass.
  corroded: { color: PALETTE.corrodedTint, amount: 0.8 },
} as const satisfies Record<StatusKind, StatusTint>;

interface Tinted {
  readonly tint: StatusTint;
  readonly originals: readonly { readonly drawable: Drawable; readonly material: Material | Material[] }[];
}

const tinted = new WeakMap<Object3D, Tinted>();
const tintedCopies = new WeakMap<Material, WeakMap<StatusTint, Material>>();
const tintColor = new Color();
const sourceColor = new Color();

/**
 * Applies a look to any object from `createModel` (models and indicators):
 * - `hover`: an emissive lift on every part.
 * - `selected`: an inverted-hull outline, `OUTLINE_WIDTH` px wide on screen at any zoom. Each part gets its own hull
 *   child, so the outline turns and pitches with `head` and `barrel`. Flat indicators have no back faces from above,
 *   so they get no visible outline.
 * - `ghost`: translucent, no depth write, no shadows. `blocked`: the same, tinted red.
 * - `upgrade`: the range ring an upgrade would give (#633): `lookUpgrade` gold at full strength, its stroke dashed, so
 *   it never reads as the solid pale ring beside it. Meant for `indicator.range`; anything else only turns gold.
 * - `none`: the original materials and shadow flags, with no hull children left behind.
 *
 * Idempotent and free when the look is unchanged, so render can call it every frame. Never mutates shared palette
 * materials: parts swap to variant materials cached per (material, look), shared by every object with that look.
 * Variants are copies taken on first use, so later changes to a source material (a health bar's fill colour) don't
 * reach them.
 */
export function setLook(object: Object3D, look: Look): void {
  const current = applied.get(object);
  if ((current?.look ?? 'none') === look) return;
  // A spawn fade (fade.ts) comes off first, so the look sees the model's own materials, then goes back on over the look.
  withoutSpawnFade(object, () => {
    if (current !== undefined) restore(object, current);
    if (look !== 'none') applyLook(object, look);
  });
}

/**
 * Tints an enemy drawn as its own object by its status (a `STATUS_TINT` row): each part's colour mixes towards
 * `tint.color` by `tint.amount`, as `INSTANCE_TINT` does for an instance. Null, or an amount of 0, puts the model's own
 * materials back.
 *
 * Sits under the looks and the spawn fade: it swaps the model's base materials with both taken off and put back on, and
 * `setLook` and `setSpawnFade` keep the base they find, so any call order gives the same result. Idempotent and free
 * when the row is unchanged. Never mutates shared palette materials: tinted copies are cached per (material, row) and
 * shared by every object with that row. Never call it on a health bar: the bar's own colours carry its meaning.
 * Rows are compared by identity: pass `STATUS_TINT`'s own rows, never copies or rows built per frame.
 */
export function setStatusTint(object: Object3D, tint: StatusTint | null): void {
  const next = tint !== null && tint.amount > 0 ? tint : undefined;
  const current = tinted.get(object);
  if (current?.tint === next) return;
  withoutSpawnFade(object, () => {
    const look = applied.get(object);
    if (look !== undefined) restore(object, look);
    if (current !== undefined) {
      for (const { drawable, material } of current.originals) drawable.material = material;
      tinted.delete(object);
    }
    if (next !== undefined) applyTint(object, next);
    if (look !== undefined) applyLook(object, look.look);
  });
}

function applyTint(object: Object3D, tint: StatusTint): void {
  const originals = collect(object).map(({ drawable, material }) => ({ drawable, material }));
  for (const { drawable, material } of originals) {
    drawable.material = Array.isArray(material) ? material.map((each) => tintedOf(each, tint)) : tintedOf(material, tint);
  }
  tinted.set(object, { tint, originals });
}

function tintedOf(source: Material, tint: StatusTint): Material {
  let byTint = tintedCopies.get(source);
  if (byTint === undefined) {
    byTint = new WeakMap();
    tintedCopies.set(source, byTint);
  }
  const cached = byTint.get(tint);
  if (cached !== undefined) return cached;

  const copy = source.clone();
  copy.name = `${source.name}#tint`;
  mixTowards(copy, tintColor.set(tint.color), tint.amount);
  byTint.set(tint, copy);
  return copy;
}

/** Mixes the colour the material draws towards `target` by `amount`. Materials with no colour stay as they are. */
function mixTowards(material: Material, target: Color, amount: number): void {
  if (material instanceof PartsMaterial) {
    // Draws mix(vertex, color, colorMix). Mixed again: mix(vertex, color', mix') with the same vertex weight.
    const mix = 1 - (1 - material.colorMix) * (1 - amount);
    sourceColor.copy(material.color).multiplyScalar(material.colorMix * (1 - amount));
    material.color.copy(target).multiplyScalar(amount).add(sourceColor).multiplyScalar(1 / mix);
    material.colorMix = mix;
    return;
  }
  colorOf(material)?.lerp(target, amount);
}

function applyLook(object: Object3D, look: Exclude<Look, 'none'>): void {
  const originals = collect(object);
  const added: Mesh[] = [];
  for (const original of originals) {
    const { drawable } = original;
    if (look === 'selected') {
      if (drawable instanceof Mesh) {
        const hull = hullFor(drawable);
        drawable.add(hull);
        added.push(hull);
      }
      continue;
    }
    drawable.material = Array.isArray(original.material)
      ? original.material.map((material) => variantOf(material, look))
      : variantOf(original.material, look);
    if (look === 'ghost' || look === 'blocked') {
      drawable.castShadow = false;
      drawable.receiveShadow = false;
    }
  }
  applied.set(object, { look, originals, hulls: added });
}

function collect(object: Object3D): Original[] {
  const found: Original[] = [];
  object.traverse((child) => {
    if (!(child instanceof Mesh || child instanceof Line || child instanceof Points)) return;
    found.push({
      drawable: child,
      material: child.material,
      castShadow: child.castShadow,
      receiveShadow: child.receiveShadow,
    });
  });
  return found;
}

function restore(object: Object3D, state: Applied): void {
  for (const { drawable, material, castShadow, receiveShadow } of state.originals) {
    drawable.material = material;
    drawable.castShadow = castShadow;
    drawable.receiveShadow = receiveShadow;
  }
  for (const hull of state.hulls) hull.removeFromParent();
  applied.delete(object);
}

function variantOf(source: Material, look: VariantLook): Material {
  let byLook = variants.get(source);
  if (byLook === undefined) {
    byLook = new Map();
    variants.set(source, byLook);
  }
  const cached = byLook.get(look);
  if (cached !== undefined) return cached;

  const variant = source.clone();
  variant.name = `${source.name}#${look}`;
  if (look === 'hover') lift(variant);
  else if (look === 'upgrade') gild(variant);
  else translucent(variant, look === 'blocked' ? blockedTint : ghostTint, look === 'blocked' ? BLOCKED_TINT : GHOST_TINT);
  byLook.set(look, variant);
  return variant;
}

function colorOf(material: Material): Color | undefined {
  return 'color' in material && material.color instanceof Color ? material.color : undefined;
}

function emissiveOf(material: Material): Color | undefined {
  return 'emissive' in material && material.emissive instanceof Color ? material.emissive : undefined;
}

function lift(material: Material): void {
  const color = colorOf(material);
  const emissive = emissiveOf(material);
  if (color === undefined) return;
  if (emissive === undefined) {
    color.lerp(white, HOVER_UNLIT_LIFT);
    return;
  }
  // A `PartsMaterial`'s shader already scales emissive by the colour it draws (tinted or not), so it lifts by white.
  if (material instanceof PartsMaterial) emissive.setScalar(HOVER_LIFT);
  else emissive.copy(color).multiplyScalar(HOVER_LIFT);
}

function gild(material: Material): void {
  if (material instanceof StrokeMaterial) material.dashed = true;
  if (material instanceof PartsMaterial) {
    material.color.copy(upgradeTint);
    material.colorMix = 1;
    return;
  }
  colorOf(material)?.copy(upgradeTint);
}

function translucent(material: Material, tint: Color, amount: number): void {
  material.transparent = true;
  material.opacity *= GHOST_OPACITY;
  material.depthWrite = false;
  if (material instanceof PartsMaterial) {
    // White times vertex colours: lerp the vertex colours themselves, as each part's own material used to be.
    material.color.copy(tint);
    material.colorMix = amount;
  } else {
    colorOf(material)?.lerp(tint, amount);
  }
  emissiveOf(material)?.copy(tint).multiplyScalar(amount * 0.25);
}

/**
 * Lowest world height the outline hull is drawn at: just above the ground chunks (y = 0, lanes included). Ground-level
 * hull vertices pushed down the screen end up below it (#174); lifting them back keeps the ring in front of the ground.
 */
export const OUTLINE_FLOOR = 0.015;

// One shared outline material. Pushes each vertex out along its smoothed normal in screen space, by a fixed number of
// pixels, so the outline keeps its width when the orthographic camera zooms.
//
// A screen push keeps the vertex's depth, so near the ground it lands underground and the ground's depth hides it (a
// grunt's planted foot). Such vertices slide along the view direction up to `floorHeight`: same pixel, nearer depth. Depth
// testing stays on, so models in front still cover the outline; vertices above the floor are untouched, so the
// hull never pokes through its own model. Chosen over `depthTest: false` (draws over nearer models) and a stencil
// outline (needs a stencil buffer and per-look model materials).
const outlineMaterial = new ShaderMaterial({
  name: 'look.outline',
  side: BackSide,
  uniforms: {
    color: { value: new Color(PALETTE.lookSelected) },
    width: { value: OUTLINE_WIDTH },
    viewport: { value: new Vector2(1, 1) },
    floorHeight: { value: OUTLINE_FLOOR },
    // Below 1 only on a spawn fade's copy (fade.ts).
    opacity: { value: 1 },
  },
  // Morph chunks: the hull follows a model's morph targets (a grunt's feet). No-ops on meshes without them.
  vertexShader: /* glsl */ `
    attribute vec3 smoothNormal;
    uniform float width;
    uniform vec2 viewport;
    uniform float floorHeight;
    #include <morphtarget_pars_vertex>
    void main() {
      vec3 transformed = vec3(position);
      #include <morphtarget_vertex>
      vec4 view = modelViewMatrix * vec4(transformed, 1.0);
      vec4 clip = projectionMatrix * view;
      vec2 pixels = (projectionMatrix * vec4(normalMatrix * smoothNormal, 0.0)).xy * viewport;
      float len = length(pixels);
      vec2 push = vec2(0.0);
      if (len > 1e-6) push = pixels / len * width * 2.0 / viewport * clip.w / vec2(projectionMatrix[0][0], projectionMatrix[1][1]);
      view.xy += push;
      // viewMatrix[1] holds world up in view space, so its dot with a view-space offset is the offset's world height.
      float height = (modelMatrix * vec4(transformed, 1.0)).y + dot(viewMatrix[1].xy, push);
      if (height < floorHeight && viewMatrix[1].z > 1e-6) view.z += (floorHeight - height) / viewMatrix[1].z;
      gl_Position = projectionMatrix * view;
    }
  `,
  fragmentShader: /* glsl */ `
    uniform vec3 color;
    uniform float opacity;
    void main() {
      gl_FragColor = vec4(color, opacity);
      #include <colorspace_fragment>
    }
  `,
});

const viewportSize = new Vector2();

/** The hull child for `mesh`, built once per mesh and reused every time it's selected again. */
function hullFor(mesh: Mesh): Mesh {
  const cached = hulls.get(mesh);
  if (cached !== undefined) return cached;
  const hull = new Mesh(hullGeometryOf(mesh.geometry), outlineMaterial);
  hull.name = 'look.outline';
  // The same array, not a copy: the hull poses with the mesh with no per-frame sync.
  if (mesh.morphTargetInfluences !== undefined) hull.morphTargetInfluences = mesh.morphTargetInfluences;
  hull.castShadow = false;
  hull.receiveShadow = false;
  // Picking must see the model, not its outline.
  hull.raycast = () => {};
  markFadeOverlay(hull);
  hull.onBeforeRender = (renderer) => {
    const viewport = outlineMaterial.uniforms.viewport;
    if (viewport === undefined) return;
    renderer.getSize(viewportSize);
    if (viewportSize.equals(viewport.value)) return;
    viewport.value.copy(viewportSize);
    outlineMaterial.uniformsNeedUpdate = true;
  };
  hulls.set(mesh, hull);
  return hull;
}

/** Shares the source's position, index and morph buffers and adds `smoothNormal`; built once per geometry. */
function hullGeometryOf(source: BufferGeometry): BufferGeometry {
  const cached = hullGeometries.get(source);
  if (cached !== undefined) return cached;
  const hull = new BufferGeometry();
  hull.setIndex(source.index);
  hull.setAttribute('position', source.getAttribute('position'));
  hull.morphAttributes = source.morphAttributes;
  hull.morphTargetsRelative = source.morphTargetsRelative;
  hull.boundingBox = source.boundingBox;
  hull.boundingSphere = source.boundingSphere;
  hull.setAttribute('smoothNormal', new Float32BufferAttribute(smoothNormals(source), 3));
  hullGeometries.set(source, hull);
  return hull;
}

/** Normals at one position closer than this cosine count as one face direction. */
const SAME_DIRECTION = 0.999;
const POSITION_PRECISION = 1e4;

/**
 * Per vertex, the average of the distinct normals of every vertex at the same position. Flat-shaded low-poly parts
 * split corners into one vertex per face; pushing those apart along their own normals cracks the hull open.
 */
function smoothNormals(geometry: BufferGeometry): Float32Array {
  const position = geometry.getAttribute('position');
  const normal = (geometry.hasAttribute('normal') ? geometry : withVertexNormals(geometry)).getAttribute('normal');
  const keys: string[] = [];
  const directions = new Map<string, Vector3[]>();
  for (let i = 0; i < position.count; i++) {
    const key = [position.getX(i), position.getY(i), position.getZ(i)]
      .map((value) => Math.round(value * POSITION_PRECISION))
      .join(',');
    keys.push(key);
    const n = new Vector3(normal.getX(i), normal.getY(i), normal.getZ(i)).normalize();
    const seen = directions.get(key) ?? [];
    if (!seen.some((other) => other.dot(n) > SAME_DIRECTION)) seen.push(n);
    directions.set(key, seen);
  }

  const out = new Float32Array(position.count * 3);
  const averages = new Map<string, Vector3>();
  for (const [key, seen] of directions) {
    const sum = seen.reduce((total, n) => total.add(n), new Vector3());
    // Opposite faces at one point (a double-sided plane) cancel out; keep the first face's normal.
    averages.set(key, sum.lengthSq() > 1e-12 ? sum.normalize() : (seen[0] ?? sum));
  }
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i];
    if (key !== undefined) averages.get(key)?.toArray(out, i * 3);
  }
  return out;
}

function withVertexNormals(geometry: BufferGeometry): BufferGeometry {
  const copy = geometry.clone();
  copy.computeVertexNormals();
  return copy;
}

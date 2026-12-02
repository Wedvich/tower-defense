import {
  Line,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Points,
  ShaderMaterial,
  type Material,
  type Object3D,
  type Side,
} from 'three';

/**
 * Name of the per-instance float attribute holding an instanced enemy's spawn fade, in [0, 1]: 1 is fully faded in.
 * Plumbing puts it on every enemy and bar `InstancedMesh`; enemy part materials dither below it.
 */
export const INSTANCE_FADE = 'instanceFade';

/** Below this amount a fading model casts no shadow: no full-strength shadow under a barely visible enemy. */
export const SPAWN_FADE_SHADOW_FROM = 0.5;

/** Name of the child that draws a fading mesh's colour. */
export const FADE_COLOR_NAME = 'fade.color';

type Drawable = Mesh | Line | Points;

/** A faded material and the opacity its source has at full strength. */
interface Faded {
  readonly material: Material;
  readonly opacity: number;
}

interface Entry {
  readonly drawable: Drawable;
  readonly material: Material | Material[];
  readonly castShadow: boolean;
  /** Mesh parts only: the child drawing colour over the drawable's depth prepass. */
  readonly color: Mesh | undefined;
  readonly prepass: Material | Material[] | undefined;
  readonly hidden: Material | Material[] | undefined;
  readonly faded: readonly Faded[];
}

interface State {
  amount: number;
  readonly entries: readonly Entry[];
}

const states = new WeakMap<Object3D, State>();
/** Per drawable, built on first fade and reused: its colour child and its faded copy of each source material. */
const colorChildren = new WeakMap<Drawable, Mesh>();
const fadedCopies = new WeakMap<Drawable, Map<Material, Material>>();
/** Meshes `setLook` adds on top of a model (outline hulls): faded in place, with no prepass of their own. */
const overlays = new WeakSet<Object3D>();
/**
 * Keyed by side and morph positions: three builds a program per material from each mesh it draws, so one prepass
 * shared by walkers (morph) and health bars (none) would rebuild its program parameters every frame both fade (#271).
 */
const prepasses = new Map<PrepassKey, Material>();
/** Never drawn (`visible: false`), so never compiled: side alone is enough. */
const hiddens = new Map<Side, Material>();

type PrepassKey = `${Side}:${'morph' | 'static'}`;

/** Marks `mesh` as an overlay: it fades by its own opacity and needs no depth prepass. For `setLook`'s outline hulls. */
export function markFadeOverlay(mesh: Mesh): void {
  overlays.add(mesh);
}

/**
 * Draws any object from `createModel` partly faded in: `amount` 0 is invisible, 1 is exactly as built. For enemies
 * and their health bars fading in on spawn.
 *
 * Alpha blending with a depth prepass. Each mesh part keeps its place in the scene but draws depth only (a shared
 * colour-less material); a `fade.color` child with the same geometry then draws the part's colour at `amount` opacity
 * where that depth matches. So only the front surface blends: no insides, and no part showing through another. Both
 * are transparent and share their sort position, and the part is older than its child, so three draws them back to
 * back, in back-to-front order with other fading models. Outline hulls fade by their own opacity. The shadow appears at
 * `SPAWN_FADE_SHADOW_FROM`.
 *
 * Free when the amount is unchanged; changing it only writes opacities. Faded materials are copies made per part on
 * first use and kept, so never shared palette materials; the copies share their source's `color`, so a health bar's
 * fill keeps recolouring while faded. At 1 the object has its original materials, flags and children again.
 */
export function setSpawnFade(object: Object3D, amount: number): void {
  const clamped = Number.isNaN(amount) ? 0 : Math.min(1, Math.max(0, amount));
  const state = states.get(object);
  if (state === undefined) {
    if (clamped < 1) apply(object, clamped);
    return;
  }
  if (state.amount === clamped) return;
  if (clamped === 1) {
    remove(object, state);
    return;
  }
  state.amount = clamped;
  for (const entry of state.entries) show(entry, clamped);
}

/**
 * Takes the fade off while `change` swaps the object's materials, then puts it back on the new ones. For `setLook`, so
 * a look and a fade combine in either call order.
 */
export function withoutSpawnFade(object: Object3D, change: () => void): void {
  const state = states.get(object);
  if (state === undefined) {
    change();
    return;
  }
  remove(object, state);
  change();
  apply(object, state.amount);
}

function apply(object: Object3D, amount: number): void {
  const drawables: Drawable[] = [];
  object.traverse((child) => {
    if (child instanceof Mesh || child instanceof Line || child instanceof Points) drawables.push(child);
  });
  const entries = drawables.map(entryFor);
  for (const entry of entries) {
    if (entry.color !== undefined) entry.drawable.add(entry.color);
    else entry.drawable.material = mapMaterials(entry.material, (source) => fadedCopy(entry.drawable, source));
    show(entry, amount);
  }
  states.set(object, { amount, entries });
}

function entryFor(drawable: Drawable): Entry {
  const { material, castShadow } = drawable;
  const base = { drawable, material, castShadow };
  if (!(drawable instanceof Mesh) || overlays.has(drawable)) {
    const faded = sources(material).map((source) => fadedOf(drawable, source));
    return { ...base, color: undefined, prepass: undefined, hidden: undefined, faded };
  }
  const color = colorChildOf(drawable);
  color.material = mapMaterials(material, (source) => fadedCopy(drawable, source));
  color.renderOrder = drawable.renderOrder;
  color.receiveShadow = drawable.receiveShadow;
  color.morphTargetInfluences = drawable.morphTargetInfluences;
  color.morphTargetDictionary = drawable.morphTargetDictionary;
  const morph = drawable.geometry.morphAttributes.position !== undefined;
  return {
    ...base,
    color,
    prepass: mapMaterials(material, (source) => prepassFor(source.side, morph)),
    hidden: mapMaterials(material, (source) => bySide(hiddens, source.side, invisible)),
    faded: sources(material).map((source) => fadedOf(drawable, source)),
  };
}

function show(entry: Entry, amount: number): void {
  for (const { material, opacity } of entry.faded) setOpacity(material, opacity * amount);
  entry.drawable.castShadow = entry.castShadow && amount >= SPAWN_FADE_SHADOW_FROM;
  if (entry.color === undefined || entry.prepass === undefined || entry.hidden === undefined) return;
  // At 0 the prepass would still write depth: an invisible enemy hiding the fading models and effects behind it.
  entry.drawable.material = amount > 0 ? entry.prepass : entry.hidden;
  entry.color.visible = amount > 0;
}

function remove(object: Object3D, state: State): void {
  for (const { drawable, material, castShadow, color } of state.entries) {
    drawable.material = material;
    drawable.castShadow = castShadow;
    color?.removeFromParent();
  }
  states.delete(object);
}

function colorChildOf(drawable: Mesh): Mesh {
  const cached = colorChildren.get(drawable);
  if (cached !== undefined) {
    cached.geometry = drawable.geometry;
    return cached;
  }
  const color = new Mesh(drawable.geometry);
  color.name = FADE_COLOR_NAME;
  color.castShadow = false;
  // Picking must see the part itself, which keeps its place and geometry while faded.
  color.raycast = () => {};
  colorChildren.set(drawable, color);
  return color;
}

function fadedOf(drawable: Drawable, source: Material): Faded {
  return { material: fadedCopy(drawable, source), opacity: source.opacity };
}

/** The drawable's own transparent copy of `source`, made once. Never a shared material: opacity is per object. */
function fadedCopy(drawable: Drawable, source: Material): Material {
  let copies = fadedCopies.get(drawable);
  if (copies === undefined) {
    copies = new Map();
    fadedCopies.set(drawable, copies);
  }
  const cached = copies.get(source);
  if (cached !== undefined) return cached;

  const copy = source.clone();
  copy.name = `${source.name}#fade`;
  // Fixed from the start, so changing the amount never recompiles a shader.
  copy.transparent = true;
  if (copy instanceof ShaderMaterial && source instanceof ShaderMaterial) {
    // Shared uniform objects: the outline's viewport and colour stay in step with the source's.
    copy.uniforms = { ...source.uniforms, opacity: { value: 1 } };
  }
  shareColor(copy, source);
  copies.set(source, copy);
  return copy;
}

/** The copy reads its source's colour object, so later recolours of the source (a health bar fill) reach it. */
function shareColor(copy: Material, source: Material): void {
  if (!hasColor(copy) || !hasColor(source)) return;
  copy.color = source.color;
}

function hasColor(material: Material): material is MeshBasicMaterial | MeshStandardMaterial {
  return material instanceof MeshBasicMaterial || material instanceof MeshStandardMaterial;
}

function setOpacity(material: Material, opacity: number): void {
  if (material instanceof ShaderMaterial) {
    const uniform = material.uniforms.opacity;
    if (uniform !== undefined) uniform.value = opacity;
    return;
  }
  material.opacity = opacity;
}

function prepassFor(side: Side, morph: boolean): Material {
  const key: PrepassKey = `${side}:${morph ? 'morph' : 'static'}`;
  const cached = prepasses.get(key);
  if (cached !== undefined) return cached;
  const material = depthOnly(side);
  prepasses.set(key, material);
  return material;
}

function bySide(cache: Map<Side, Material>, side: Side, create: (side: Side) => Material): Material {
  const cached = cache.get(side);
  if (cached !== undefined) return cached;
  const material = create(side);
  cache.set(side, material);
  return material;
}

/**
 * Writes depth and no colour. Transparent, so it sorts with its colour child; pushed back a little so the child, from
 * a different shader, still passes the depth test on the same surface.
 */
function depthOnly(side: Side): Material {
  return new MeshBasicMaterial({
    name: 'fade.prepass',
    side,
    colorWrite: false,
    transparent: true,
    polygonOffset: true,
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 1,
  });
}

function invisible(side: Side): Material {
  return new MeshBasicMaterial({ name: 'fade.hidden', side, visible: false });
}

function sources(material: Material | Material[]): Material[] {
  return Array.isArray(material) ? material : [material];
}

function mapMaterials(material: Material | Material[], map: (source: Material) => Material): Material | Material[] {
  return Array.isArray(material) ? material.map(map) : map(material);
}

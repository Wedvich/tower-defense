import {
  BufferGeometry,
  Color,
  Euler,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  Mesh,
  Quaternion,
  Vector3,
  type Intersection,
  type Object3D,
  type Raycaster,
} from 'three';
import type { Entity } from '../sim/index.ts';
import { CAMERA_ROTATION } from './camera.ts';
import { toScene, toSceneYaw } from './coords.ts';
import { INSTANCE_FADE, type InstancedPart } from './models/index.ts';
import { WALKERS } from './walkers.ts';

/** The bar every instanced enemy carries, and whose parts are its bar meshes. */
export const HEALTH_BAR_ID = 'indicator.healthbar';
/** The bar part whose matrix and colour come from `healthBarFill`. */
const FILL_PART = 'fill';
/** Slots a mesh starts with; it doubles when full. */
export const INITIAL_CAPACITY = 64;

/**
 * The art `EnemyInstances` draws from, named as `models/index.ts` exports it so `WorldView` passes the registry
 * itself. Tests pass parts of their own.
 */
export interface EnemyArt {
  isInstanced(assetId: string): boolean;
  instanced(assetId: string): readonly InstancedPart[];
  /** Built once per type: the scratch model the walk poses, and the `healthBarAnchor` the bar sits at. */
  createModel(assetId: string): Object3D;
  healthBarFill(widthShare: number, healthFraction: number, out: { readonly matrix: Matrix4; readonly color: Color }): void;
}

/** One enemy as drawn this frame. */
export interface EnemyPose {
  /** Drawn (interpolated) sim position, in tiles. */
  readonly x: number;
  readonly y: number;
  /** Height above the ground, in tiles: 0 for a walker, the arc of a hop into the crater (`hop.ts`). */
  readonly lift: number;
  /** Drawn facing, sim radians. */
  readonly yaw: number;
  /** Drawn distance along its path, which the walk steps by; undefined stands at the rest pose. */
  readonly walked: number | undefined;
  /** Spawn fade in [0, 1], 1 fully in. */
  readonly fade: number;
  /** Fraction of full health; undefined draws no bar. */
  readonly health: number | undefined;
}

export interface InstanceHit {
  readonly entity: Entity;
  readonly distance: number;
}

/**
 * A shallow copy of a part's geometry that shares every buffer, so a mesh can carry its own `INSTANCE_FADE` without
 * touching the artist's shared geometry. Never disposed: `dispose()` deletes the GL buffers of every attribute on it,
 * shared ones included, breaking everything else drawn from the part.
 */
function wrap(geometry: BufferGeometry): BufferGeometry {
  const wrapper = new BufferGeometry();
  wrapper.name = geometry.name;
  wrapper.setIndex(geometry.index);
  for (const [name, attribute] of Object.entries(geometry.attributes)) wrapper.setAttribute(name, attribute);
  const { position, normal, color } = geometry.morphAttributes;
  if (position !== undefined) wrapper.morphAttributes.position = position;
  if (normal !== undefined) wrapper.morphAttributes.normal = normal;
  if (color !== undefined) wrapper.morphAttributes.color = color;
  wrapper.morphTargetsRelative = geometry.morphTargetsRelative;
  for (const { start, count, materialIndex } of geometry.groups) wrapper.addGroup(start, count, materialIndex);
  wrapper.setDrawRange(geometry.drawRange.start, geometry.drawRange.count);
  // Cloned: computing bounds on the wrapper writes into its own copies, never the part's.
  wrapper.boundingBox = geometry.boundingBox?.clone() ?? null;
  wrapper.boundingSphere = geometry.boundingSphere?.clone() ?? null;
  return wrapper;
}

interface GroupOptions {
  /** The scratch mesh whose morph influences pose every slot; undefined for parts that don't walk. */
  readonly morphSource: Mesh | undefined;
  /** Parts whose instances carry a colour (the bar fill's health colour). */
  readonly coloured: (part: InstancedPart) => boolean;
  readonly renderOrder: (part: InstancedPart) => number;
}

const WHITE = new Color(1, 1, 1);

/**
 * One `InstancedMesh` per part, all sharing one packed slot table: slots `0 … count − 1` are live, in the same order in
 * every mesh.
 */
class InstanceGroup {
  readonly meshes: InstancedMesh[] = [];
  /** Slot → entity. */
  readonly entities: Entity[] = [];
  private readonly slots = new Map<Entity, number>();
  /** Slot → the frame it was last set in. */
  private readonly stamps: number[] = [];
  private readonly wrappers: readonly BufferGeometry[];
  private readonly fades: InstancedBufferAttribute[] = [];
  private capacity = INITIAL_CAPACITY;
  private readonly parent: Object3D;
  private readonly parts: readonly InstancedPart[];
  private readonly options: GroupOptions;

  constructor(parent: Object3D, parts: readonly InstancedPart[], options: GroupOptions) {
    this.parent = parent;
    this.parts = parts;
    this.options = options;
    this.wrappers = parts.map(({ geometry }) => wrap(geometry));
    for (let index = 0; index < parts.length; index++) this.install(index, undefined);
  }

  has(entity: Entity): boolean {
    return this.slots.has(entity);
  }

  /** The entity's slot, taking a new one if it has none; stamps it as set in `frame`. */
  slotFor(entity: Entity, frame: number): number {
    let slot = this.slots.get(entity);
    if (slot === undefined) {
      if (this.entities.length === this.capacity) this.grow();
      slot = this.entities.length;
      this.entities.push(entity);
      this.stamps.push(frame);
      this.slots.set(entity, slot);
      for (const mesh of this.meshes) mesh.count = this.entities.length;
    }
    this.stamps[slot] = frame;
    return slot;
  }

  writeMatrix(part: number, slot: number, matrix: Matrix4): void {
    this.meshes[part]?.setMatrixAt(slot, matrix);
  }

  writeColor(part: number, slot: number, color: Color): void {
    this.meshes[part]?.setColorAt(slot, color);
  }

  writeFade(slot: number, fade: number): void {
    for (const attribute of this.fades) attribute.setX(slot, fade);
  }

  /** Copies the morph source's current influences into the slot of every mesh that walks. */
  writeMorph(slot: number): void {
    const source = this.options.morphSource;
    if (source === undefined) return;
    for (const mesh of this.meshes) {
      if (mesh.morphTexture !== null) mesh.setMorphAt(slot, source);
    }
  }

  /** Frees the slots not set in `frame`, then flags everything written for upload. */
  end(frame: number): void {
    // Downward, so the last slot swapped into a freed one has already been checked.
    for (let slot = this.entities.length - 1; slot >= 0; slot--) {
      if (this.stamps[slot] !== frame) this.free(slot);
    }
    for (const mesh of this.meshes) {
      mesh.count = this.entities.length;
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor !== null) mesh.instanceColor.needsUpdate = true;
      if (mesh.morphTexture !== null) mesh.morphTexture.needsUpdate = true;
    }
    for (const attribute of this.fades) attribute.needsUpdate = true;
  }

  /** Empties the slot table. Disposes nothing: the meshes and wrappers live on for the next world. */
  reset(): void {
    this.slots.clear();
    this.entities.length = 0;
    this.stamps.length = 0;
    for (const mesh of this.meshes) mesh.count = 0;
  }

  /** The nearest instance under the ray whose entity isn't `skipped`. Only the first `count` instances are tested. */
  raycast(raycaster: Raycaster, hits: Intersection[], skipped: ReadonlySet<Entity>): InstanceHit | null {
    let nearest: InstanceHit | null = null;
    for (const mesh of this.meshes) {
      // Three caches the bounding sphere of every instance on the first raycast and skips the mesh when the ray misses
      // it, but enemies move every frame.
      mesh.boundingSphere = null;
      hits.length = 0;
      // Sorted nearest first, so the first hit not skipped is this mesh's nearest.
      for (const hit of raycaster.intersectObject(mesh, false, hits)) {
        const entity = hit.instanceId === undefined ? undefined : this.entities[hit.instanceId];
        if (entity === undefined || skipped.has(entity)) continue;
        if (nearest === null || hit.distance < nearest.distance) nearest = { entity, distance: hit.distance };
        break;
      }
    }
    return nearest;
  }

  /** Swaps the last slot into `slot`, every per-instance value with it. */
  private free(slot: number): void {
    const last = this.entities.length - 1;
    const freed = this.entities[slot];
    const moved = this.entities[last];
    if (freed === undefined || moved === undefined) return;
    if (slot !== last) {
      for (const mesh of this.meshes) {
        copyRow(mesh.instanceMatrix.array, 16, last, slot);
        if (mesh.instanceColor !== null) copyRow(mesh.instanceColor.array, 3, last, slot);
        const morph = mesh.morphTexture?.image.data;
        if (morph !== undefined && morph !== null) copyRow(morph, morph.length / this.capacity, last, slot);
      }
      for (const attribute of this.fades) copyRow(attribute.array, 1, last, slot);
      this.entities[slot] = moved;
      this.stamps[slot] = this.stamps[last] ?? 0;
      this.slots.set(moved, slot);
    }
    this.entities.pop();
    this.stamps.pop();
    this.slots.delete(freed);
  }

  private grow(): void {
    this.capacity *= 2;
    for (let index = 0; index < this.parts.length; index++) this.install(index, this.meshes[index]);
  }

  /**
   * Builds part `index`'s mesh at the current capacity on its wrapper, with the live slots of `previous` copied over,
   * and puts it in `previous`'s place.
   */
  private install(index: number, previous: InstancedMesh | undefined): void {
    const part = this.parts[index];
    const wrapper = this.wrappers[index];
    if (part === undefined || wrapper === undefined) return;
    const live = this.entities.length;
    const mesh = new InstancedMesh(wrapper, part.material, this.capacity);
    // Three sizes the morph texture from `count` on the first `setMorphAt` and drops rows past it, so the first call
    // comes while `count` is still the capacity.
    const source = this.options.morphSource;
    const targets = wrapper.morphAttributes.position?.length;
    if (source !== undefined && targets !== undefined && targets === source.morphTargetInfluences?.length) {
      mesh.setMorphAt(0, source);
    }
    // Set now, so the program is built with instance colour from the first frame.
    if (this.options.coloured(part)) mesh.setColorAt(0, WHITE);

    const fade = new InstancedBufferAttribute(new Float32Array(this.capacity), 1);
    const previousFade = this.fades[index];
    if (previous !== undefined) {
      mesh.instanceMatrix.array.set(previous.instanceMatrix.array.subarray(0, live * 16));
      if (previous.instanceColor !== null && mesh.instanceColor !== null) {
        mesh.instanceColor.array.set(previous.instanceColor.array.subarray(0, live * 3));
      }
      const from = previous.morphTexture?.image.data;
      const to = mesh.morphTexture?.image.data;
      if (from !== undefined && from !== null && to !== undefined && to !== null) {
        to.set(from.subarray(0, (from.length / (this.capacity / 2)) * live));
      }
      if (previousFade !== undefined) fade.array.set(previousFade.array.subarray(0, live));
    }
    // Replacing the fade attribute leaves the old one's GL buffer allocated until the page closes: only disposing the
    // wrapper frees it, and that would delete the part's shared buffers too. It's bounded, a few KB per doubling.
    wrapper.setAttribute(INSTANCE_FADE, fade);
    this.fades[index] = fade;

    mesh.count = live;
    mesh.name = part.name;
    // One set of meshes spans the whole map; the GPU clips off-screen instances.
    mesh.frustumCulled = false;
    mesh.castShadow = part.castShadow;
    mesh.receiveShadow = part.receiveShadow;
    if (part.depthMaterial !== undefined) mesh.customDepthMaterial = part.depthMaterial;
    mesh.renderOrder = this.options.renderOrder(part);

    if (previous !== undefined) {
      this.parent.remove(previous);
      // Frees its instance matrix, colour and morph texture; never the wrapper geometry.
      previous.dispose();
    }
    this.parent.add(mesh);
    this.meshes[index] = mesh;
  }
}

function copyRow(array: { copyWithin(target: number, start: number, end: number): unknown }, size: number, from: number, to: number): void {
  array.copyWithin(to * size, from * size, (from + 1) * size);
}

/** An instanced enemy type: its meshes, the scratch model the walk poses, and where its bar sits. */
interface EnemyType {
  readonly group: InstanceGroup;
  readonly scratch: Object3D;
  /** `healthBarAnchor`'s height; undefined for a model without one, which draws no bar, as objects do. */
  readonly anchor: number | undefined;
}

/**
 * Draws enemies and their health bars as instances: one `InstancedMesh` per part per enemy type, and one per bar part
 * for every bar (docs/ARCHITECTURE.md, "Instanced enemies"). Lives as long as `WorldView`; a new world `reset`s it.
 * Each frame: `begin`, `set` once per drawn enemy, `end`.
 */
export class EnemyInstances {
  private readonly types = new Map<string, EnemyType>();
  private bars: InstanceGroup | undefined;
  /** Entities drawn as hops this frame: drawn like any instance, never picked. */
  private readonly hops = new Set<Entity>();
  private frame = 0;
  private readonly matrix = new Matrix4();
  private readonly barMatrix = new Matrix4();
  private readonly fill = { matrix: new Matrix4(), color: new Color() };
  private readonly fillMatrix = new Matrix4();
  private readonly position = new Vector3();
  private readonly rotation = new Quaternion();
  private readonly euler = new Euler();
  private readonly barRotation = new Quaternion().setFromEuler(CAMERA_ROTATION);
  private readonly unit = new Vector3(1, 1, 1);
  private readonly hits: Intersection[] = [];
  private readonly parent: Object3D;
  private readonly art: EnemyArt;

  constructor(parent: Object3D, art: EnemyArt) {
    this.parent = parent;
    this.art = art;
  }

  /** Whether an enemy drawn as `assetId` can be an instance: its parts and the bar's are registered. */
  accepts(assetId: string): boolean {
    return this.art.isInstanced(assetId) && this.art.isInstanced(HEALTH_BAR_ID);
  }

  begin(): void {
    this.frame++;
    this.hops.clear();
  }

  /** Draws `entity` this frame. Only for an `assetId` it `accepts`. */
  set(entity: Entity, assetId: string, pose: EnemyPose): void {
    const type = this.typeOf(assetId);
    const { group, scratch, anchor } = type;
    const slot = group.slotFor(entity, this.frame);
    this.position.copy(toScene(pose.x, pose.y, pose.lift, this.position));
    this.rotation.setFromEuler(this.euler.set(0, toSceneYaw(pose.yaw), 0));
    this.matrix.compose(this.position, this.rotation, this.unit);
    for (let part = 0; part < group.meshes.length; part++) group.writeMatrix(part, slot, this.matrix);
    group.writeFade(slot, pose.fade);
    const walker = WALKERS.get(assetId);
    if (walker !== undefined) {
      walker.setWalkPhase(scratch, (pose.walked ?? 0) / walker.stride);
      group.writeMorph(slot);
    }
    if (pose.health !== undefined && anchor !== undefined) this.setBar(entity, pose, anchor);
  }

  /**
   * Draws a hop into the crater (`hop.ts`) this frame, as an instance the raycast skips. Its entity is gone from the
   * world, and entity ids are never reused, so it can't clash with a live enemy's slot.
   */
  setHop(entity: Entity, assetId: string, pose: EnemyPose): void {
    this.hops.add(entity);
    this.set(entity, assetId, pose);
  }

  /** Frees the slots of enemies not `set` since `begin`, and flags every mesh for upload. */
  end(): void {
    for (const { group } of this.types.values()) group.end(this.frame);
    this.bars?.end(this.frame);
  }

  /** Empties every slot table for a new world. Keeps and disposes nothing else: meshes are reused. */
  reset(): void {
    for (const { group } of this.types.values()) group.reset();
    this.bars?.reset();
    this.hops.clear();
  }

  has(entity: Entity): boolean {
    for (const { group } of this.types.values()) {
      if (group.has(entity)) return true;
    }
    return false;
  }

  hasBar(entity: Entity): boolean {
    return this.bars?.has(entity) ?? false;
  }

  /**
   * The nearest instanced enemy under the ray, as drawn last frame. Bars aren't hit, as an object's bar isn't, and nor
   * are hops.
   */
  raycast(raycaster: Raycaster): InstanceHit | null {
    let nearest: InstanceHit | null = null;
    for (const { group } of this.types.values()) {
      const hit = group.raycast(raycaster, this.hits, this.hops);
      if (hit !== null && (nearest === null || hit.distance < nearest.distance)) nearest = hit;
    }
    return nearest;
  }

  /** The type's meshes, built on its first instance so `instanced` is only asked for registered ids. */
  private typeOf(assetId: string): EnemyType {
    const existing = this.types.get(assetId);
    if (existing !== undefined) return existing;
    const scratch = this.art.createModel(assetId);
    const type: EnemyType = {
      group: new InstanceGroup(this.parent, this.art.instanced(assetId), {
        morphSource: morphSourceOf(scratch),
        coloured: () => false,
        renderOrder: () => 0,
      }),
      scratch,
      anchor: scratch.getObjectByName('healthBarAnchor')?.position.y,
    };
    this.types.set(assetId, type);
    return type;
  }

  private setBar(entity: Entity, pose: EnemyPose, anchor: number): void {
    this.bars ??= new InstanceGroup(this.parent, this.art.instanced(HEALTH_BAR_ID), {
      morphSource: undefined,
      coloured: (part) => part.name === FILL_PART,
      // As the bar model's fill: layers are close, so draw order settles them if depth ties.
      renderOrder: (part) => (part.name === FILL_PART ? 1 : 0),
    });
    const bars = this.bars;
    const slot = bars.slotFor(entity, this.frame);
    this.barMatrix.compose(toScene(pose.x, pose.y, pose.lift + anchor, this.position), this.barRotation, this.unit);
    this.art.healthBarFill(pose.health ?? 0, pose.health ?? 0, this.fill);
    this.fillMatrix.multiplyMatrices(this.barMatrix, this.fill.matrix);
    for (let part = 0; part < bars.meshes.length; part++) {
      if (bars.meshes[part]?.name === FILL_PART) {
        bars.writeMatrix(part, slot, this.fillMatrix);
        bars.writeColor(part, slot, this.fill.color);
      } else {
        bars.writeMatrix(part, slot, this.barMatrix);
      }
    }
    bars.writeFade(slot, pose.fade);
  }
}

/** The mesh in a scratch model whose morph influences the walk sets. */
function morphSourceOf(model: Object3D): Mesh | undefined {
  let source: Mesh | undefined;
  model.traverse((child) => {
    if (source === undefined && child instanceof Mesh && child.morphTargetInfluences !== undefined) source = child;
  });
  return source;
}

import { type Object3D, Vector3 } from 'three';
import {
  Facing,
  Position,
  PreviousFacing,
  PreviousPosition,
  Renderable,
  lerpAngle,
  type Entity,
  type WorldReader,
} from '../sim/index.ts';
import { toScene, toSceneYaw } from './coords.ts';
import { createModel } from './models/index.ts';

interface Synced {
  readonly object: Object3D;
  readonly assetId: string;
}

/**
 * Keeps one Object3D per entity with Position and Renderable under `parent`.
 * Renderer-side state, not game state (docs/ARCHITECTURE.md, "Rendering").
 */
export class EntitySync {
  private readonly objects = new Map<Entity, Synced>();
  private readonly seen = new Set<Entity>();
  private readonly target = new Vector3();
  private readonly parent: Object3D;

  constructor(parent: Object3D) {
    this.parent = parent;
  }

  get size(): number {
    return this.objects.size;
  }

  objectFor(entity: Entity): Object3D | undefined {
    return this.objects.get(entity)?.object;
  }

  /** `alpha` in [0, 1]: how far real time is between the previous tick and the current one. */
  update(world: WorldReader, alpha: number): void {
    this.seen.clear();
    for (const [entity, position, renderable] of world.query(Position, Renderable)) {
      this.seen.add(entity);
      const object = this.ensure(entity, renderable.assetId);
      const previous = world.get(entity, PreviousPosition) ?? position;
      const x = previous.x + (position.x - previous.x) * alpha;
      const y = previous.y + (position.y - previous.y) * alpha;
      object.position.copy(toScene(x, y, 0, this.target));
      const facing = world.get(entity, Facing);
      if (facing === undefined) continue;
      const previousFacing = world.get(entity, PreviousFacing) ?? facing;
      object.rotation.y = toSceneYaw(lerpAngle(previousFacing.angle, facing.angle, alpha));
    }
    for (const [entity, { object }] of this.objects) {
      if (this.seen.has(entity)) continue;
      this.parent.remove(object);
      this.objects.delete(entity);
    }
  }

  /** Removes every object, e.g. when a new world replaces the old one. */
  clear(): void {
    for (const { object } of this.objects.values()) this.parent.remove(object);
    this.objects.clear();
  }

  private ensure(entity: Entity, assetId: string): Object3D {
    const existing = this.objects.get(entity);
    if (existing !== undefined && existing.assetId === assetId) return existing.object;
    if (existing !== undefined) this.parent.remove(existing.object);
    const object = createModel(assetId);
    this.parent.add(object);
    this.objects.set(entity, { object, assetId });
    return object;
  }
}

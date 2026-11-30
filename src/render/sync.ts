import { Group, type Object3D, Vector3 } from 'three';
import {
  Facing,
  Position,
  PreviousFacing,
  PreviousPosition,
  Projectile,
  Renderable,
  lerpAngle,
  type Entity,
  type Point,
  type WorldReader,
} from '../sim/index.ts';
import { boltHeight, boltPitch } from './arc.ts';
import { toScene, toSceneYaw } from './coords.ts';
import { createModel } from './models/index.ts';
import { MUZZLE_HEIGHT } from './models/tower.ts';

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
  /** Where each projectile was first drawn: the start of its arc. The sim only knows where it is now. */
  private readonly launches = new Map<Entity, Point>();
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
    for (const [entity, , renderable] of world.query(Position, Renderable)) {
      this.seen.add(entity);
      const projectile = world.get(entity, Projectile);
      const object = this.ensure(entity, renderable.assetId, projectile !== undefined);
      const drawn = interpolatedPosition(world, entity, alpha);
      if (drawn === undefined) continue;

      let elevation = 0;
      let pitch = 0;
      if (projectile !== undefined) {
        // Height and pitch come from the drawn (interpolated) position, so they glide with it between ticks.
        const launch = this.launchOf(entity, drawn);
        const aim = interpolatedPosition(world, projectile.target, alpha) ?? { x: projectile.lastX, y: projectile.lastY };
        const travelled = Math.hypot(drawn.x - launch.x, drawn.y - launch.y);
        const distance = travelled + Math.hypot(aim.x - drawn.x, aim.y - drawn.y);
        const progress = distance > 0 ? travelled / distance : 1;
        elevation = boltHeight(progress, distance);
        pitch = boltPitch(progress, distance);
      }
      object.position.copy(toScene(drawn.x, drawn.y, elevation, this.target));

      const facing = world.get(entity, Facing);
      if (facing === undefined) continue;
      const previousFacing = world.get(entity, PreviousFacing) ?? facing;
      // Euler order XYZ pitches about the model's own z (nose along +x) before yawing it.
      object.rotation.set(0, toSceneYaw(lerpAngle(previousFacing.angle, facing.angle, alpha)), pitch);
    }
    for (const [entity, { object }] of this.objects) {
      if (this.seen.has(entity)) continue;
      this.parent.remove(object);
      this.objects.delete(entity);
      this.launches.delete(entity);
    }
  }

  /** Removes every object, e.g. when a new world replaces the old one. */
  clear(): void {
    for (const { object } of this.objects.values()) this.parent.remove(object);
    this.objects.clear();
    this.launches.clear();
  }

  private launchOf(entity: Entity, drawn: Point): Point {
    const existing = this.launches.get(entity);
    if (existing !== undefined) return existing;
    this.launches.set(entity, drawn);
    return drawn;
  }

  private ensure(entity: Entity, assetId: string, projectile: boolean): Object3D {
    const existing = this.objects.get(entity);
    if (existing !== undefined && existing.assetId === assetId) return existing.object;
    if (existing !== undefined) this.parent.remove(existing.object);
    const object = projectile ? centredPivot(createModel(assetId)) : createModel(assetId);
    this.parent.add(object);
    this.objects.set(entity, { object, assetId });
    return object;
  }
}

function interpolatedPosition(world: WorldReader, entity: Entity, alpha: number): Point | undefined {
  const position = world.get(entity, Position);
  if (position === undefined) return undefined;
  const previous = world.get(entity, PreviousPosition) ?? position;
  return {
    x: previous.x + (position.x - previous.x) * alpha,
    y: previous.y + (position.y - previous.y) * alpha,
  };
}

/**
 * Projectile models have MUZZLE_HEIGHT built into their geometry (models/bolt.ts). Shifting the model
 * down inside a pivot puts the pivot at the projectile's centre, so it pitches in place and its
 * elevation is the projectile's actual height.
 */
function centredPivot(model: Object3D): Object3D {
  const pivot = new Group();
  pivot.name = `${model.name}.pivot`;
  model.position.y = -MUZZLE_HEIGHT;
  pivot.add(model);
  return pivot;
}

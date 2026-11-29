import type { Object3D, Scene } from 'three';
import { selectPath, type GameEvent, type WorldReader } from '../sim/index.ts';
import { createEffects, type Effects } from './effects/index.ts';
import { createPathTiles } from './path.ts';
import { EntitySync } from './sync.ts';

export interface RenderFrame {
  /** How far real time is between the last two ticks, in [0, 1]. */
  readonly alpha: number;
  /** Events from every step this frame, in order. */
  readonly events: readonly GameEvent[];
  readonly realSeconds: number;
}

/**
 * Everything in the scene that belongs to one world: entity objects, path tiles and effects.
 * A different world (restart) drops all of it first, since entity ids start over in a new world.
 */
export class WorldView {
  readonly sync: EntitySync;
  private readonly scene: Scene;
  private readonly effects: Effects;
  private world: WorldReader | undefined;
  private path: Object3D | undefined;

  constructor(scene: Scene, effects: Effects = createEffects(scene)) {
    this.scene = scene;
    this.sync = new EntitySync(scene);
    this.effects = effects;
  }

  update(world: WorldReader, frame: RenderFrame): void {
    if (world !== this.world) this.bind(world);
    this.sync.update(world, frame.alpha);
    this.effects.handle(frame.events);
    this.effects.update(frame.realSeconds);
  }

  private bind(world: WorldReader): void {
    this.sync.clear();
    this.effects.clear();
    if (this.path !== undefined) this.scene.remove(this.path);
    // Fixed for the lifetime of a world, so built once per world.
    this.path = createPathTiles(selectPath(world).tiles);
    this.scene.add(this.path);
    this.world = world;
  }
}

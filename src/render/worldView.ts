import type { Group, Object3D, Scene } from 'three';
import { DT, selectClock, selectMap, type Entity, type GameEvent, type WorldReader } from '../sim/index.ts';
import type { View } from './camera.ts';
import { createEffects, type Effects } from './effects/index.ts';
import { EnemyInstances, type EnemyArt } from './enemies.ts';
import { createGround, disposeGround } from './ground.ts';
import { createModel, healthBarFill, instanced, isInstanced } from './models/index.ts';
import { OverlayView, lookedAt, type Overlay } from './overlay.ts';
import { createPathTiles } from './path.ts';
import { SiteMarkers } from './siteMarkers.ts';
import { EntitySync } from './sync.ts';

export interface RenderFrame {
  /** How far real time is between the last two ticks, in [0, 1]. */
  readonly alpha: number;
  /** Events from every step this frame, in order. */
  readonly events: readonly GameEvent[];
  /** Hover and placement state from the UI, drawn over the world. */
  readonly overlay: Overlay;
  /** Where the camera looks and how far it's zoomed, from the UI's camera. The renderer draws from it. */
  readonly view: View;
  /** Real time in seconds, from any fixed origin: for placement aids that move while the game is paused. */
  readonly realTime: number;
}

/** The asset registry, as enemy instances draw from it. */
const REGISTRY: EnemyArt = { isInstanced, instanced, createModel, healthBarFill };

/**
 * Everything in the scene that belongs to one world: ground, lane tiles, entity objects, overlay and effects.
 * A different world (restart) drops all of it first, since entity ids start over in a new world.
 */
export class WorldView {
  readonly sync: EntitySync;
  /** Kept across worlds: a new world empties it and disposes nothing (docs/ARCHITECTURE.md, "Instanced enemies"). */
  readonly instances: EnemyInstances;
  private readonly overlay: OverlayView;
  /** Drawn after the overlay, so a marker sits above the placement ghost. */
  readonly siteMarkers: SiteMarkers;
  private readonly scene: Scene;
  private readonly effects: Effects;
  private world: WorldReader | undefined;
  private ground: Group | undefined;
  private path: Object3D | undefined;
  /** Game time drawn last frame, in ticks; undefined until the first frame of a world. */
  private lastGameTicks: number | undefined;
  private readonly looked = new Set<Entity>();

  constructor(scene: Scene, effects: Effects = createEffects(scene), art: EnemyArt = REGISTRY) {
    this.scene = scene;
    this.instances = new EnemyInstances(scene, art);
    this.sync = new EntitySync(scene, this.instances);
    this.overlay = new OverlayView(scene);
    this.siteMarkers = new SiteMarkers(scene);
    this.effects = effects;
  }

  update(world: WorldReader, frame: RenderFrame): void {
    if (world !== this.world) this.bind(world);
    this.sync.handle(frame.events);
    const { hovered, selection } = lookedAt(world, frame.overlay);
    this.looked.clear();
    if (hovered !== null) this.looked.add(hovered);
    if (selection !== null) this.looked.add(selection.entity);
    this.sync.update(world, frame.alpha, this.looked);
    this.overlay.update(world, frame.overlay, (entity) => this.sync.objectFor(entity));
    this.siteMarkers.update(world, frame.overlay.placing, frame.realTime);
    this.effects.handle(frame.events);
    this.effects.update(this.advanceGameSeconds(world, frame.alpha));
  }

  /**
   * Effects run on game time, like everything else in the world: still while paused, faster at
   * ×2 and ×4. Clamped at 0 so a step backwards in alpha never rewinds them.
   */
  private advanceGameSeconds(world: WorldReader, alpha: number): number {
    const gameTicks = selectClock(world).tick + alpha;
    const previous = this.lastGameTicks ?? gameTicks;
    this.lastGameTicks = gameTicks;
    return Math.max(0, gameTicks - previous) * DT;
  }

  private bind(world: WorldReader): void {
    this.sync.clear();
    this.overlay.clear();
    this.siteMarkers.clear();
    this.effects.clear();
    if (this.ground !== undefined) {
      this.scene.remove(this.ground);
      disposeGround(this.ground);
    }
    if (this.path !== undefined) this.scene.remove(this.path);
    // Fixed for the lifetime of a world, so built once per world.
    const map = selectMap(world);
    this.ground = createGround(map);
    this.path = createPathTiles(map.lanes.flatMap(({ tiles }) => tiles));
    this.scene.add(this.ground, this.path);
    this.world = world;
    this.lastGameTicks = undefined;
  }
}

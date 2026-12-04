import type { Object3D, Scene } from 'three';
import { DT, selectClock, selectMap, selectVolcano, type Entity, type GameEvent, type Point, type WorldReader } from '../sim/index.ts';
import type { View } from './camera.ts';
import { createEffects, type Effects } from './effects/index.ts';
import { createTerrain, type Terrain } from './chunks.ts';
import { EnemyInstances, type EnemyArt } from './enemies.ts';
import { toScene } from './coords.ts';
import { createModel, healthBarFill, instanced, isInstanced, setVolcanoFill } from './models/index.ts';
import { OverlayView, lookedAt, type Overlay } from './overlay.ts';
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
 * Everything in the scene that belongs to one world: terrain, entity objects, overlay and effects.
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
  private terrain: Terrain | undefined;
  /**
   * The volcano on the crater: static for a world's lifetime, not an entity. Kept across worlds and moved, since each
   * one owns a `VolcanoMaterial` that nothing disposes. Built on the first crater; out of the scene on a map without one.
   */
  private volcano: Object3D | undefined;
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
    this.sync.handle(frame.events, selectMap(world).crater);
    const { hovered, selection } = lookedAt(world, frame.overlay);
    this.looked.clear();
    if (hovered !== null) this.looked.add(hovered);
    if (selection !== null) this.looked.add(selection.entity);
    this.sync.update(world, frame.alpha, this.looked);
    if (this.volcano?.parent === this.scene) {
      const { fill, threshold } = selectVolcano(world);
      setVolcanoFill(this.volcano, fill / threshold);
    }
    this.overlay.update(world, frame.overlay, (entity) => this.sync.objectFor(entity));
    this.siteMarkers.update(world, frame.overlay.placing, frame.realTime);
    const gameTicks = selectClock(world).tick + frame.alpha;
    this.effects.handle(frame.events, { crater: selectMap(world).crater, gameTicks });
    this.effects.update(this.advanceGameSeconds(gameTicks));
  }

  /**
   * Effects run on game time, like everything else in the world: still while paused, faster at
   * ×2 and ×4. Clamped at 0 so a step backwards in alpha never rewinds them.
   */
  private advanceGameSeconds(gameTicks: number): number {
    const previous = this.lastGameTicks ?? gameTicks;
    this.lastGameTicks = gameTicks;
    return Math.max(0, gameTicks - previous) * DT;
  }

  private bind(world: WorldReader): void {
    this.sync.clear();
    this.overlay.clear();
    this.siteMarkers.clear();
    this.effects.clear();
    if (this.terrain !== undefined) {
      this.scene.remove(this.terrain.object);
      this.terrain.dispose();
    }
    // Fixed for the lifetime of a world, so built once per world.
    this.terrain = createTerrain(selectMap(world));
    this.scene.add(this.terrain.object);
    this.placeVolcano(selectMap(world).crater);
    this.world = world;
    this.lastGameTicks = undefined;
  }

  /** Stands the volcano on the crater's centre, or takes it out of the scene on a map without a crater. */
  private placeVolcano(crater: Point | null): void {
    if (crater === null) {
      if (this.volcano !== undefined) this.scene.remove(this.volcano);
      return;
    }
    this.volcano ??= createModel('volcano.crater');
    this.volcano.name = 'volcano';
    toScene(crater.x, crater.y, 0, this.volcano.position);
    this.scene.add(this.volcano);
  }
}

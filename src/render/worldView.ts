import type { Camera, Object3D, Scene } from 'three';
import {
  DT,
  inFog,
  selectClock,
  selectMap,
  selectRegions,
  selectVolcano,
  type Entity,
  type GameEvent,
  type Point,
  type WorldReader,
} from '../sim/index.ts';
import type { View } from './camera.ts';
import { createEffects, type Effects } from './effects/index.ts';
import { DAMAGE_TEXT_SECONDS } from './effects/damageText.ts';
import { DEATH_SECONDS } from './effects/death.ts';
import { GOLD_TEXT_SECONDS } from './effects/goldText.ts';
import { HIT_SECONDS } from './effects/hit.ts';
import { MISS_PUFF_SECONDS } from './effects/miss.ts';
import { MUZZLE_SECONDS } from './effects/muzzle.ts';
import { TOWER_LAND_SECONDS } from './effects/towerLand.ts';
import { createTerrain, GROUND_NAME, type Terrain } from './chunks.ts';
import { EnemyInstances, type EnemyArt } from './enemies.ts';
import { FogLayer, FogReveal } from './fog.ts';
import { toScene } from './coords.ts';
import { createModel, healthBarFill, instanced, isInstanced, setSpawnFade, setVolcanoFill } from './models/index.ts';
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

/** Whether an event plays an effect where it happened: true for events with no place, and for places out of the fog. */
function inSight(world: WorldReader, event: GameEvent): boolean {
  return !('x' in event) || !inFog(world, event);
}

/**
 * Game seconds the effects an event starts on arrival live, by event type. Effects start those at age 0 whatever the
 * event's tick, so an event delivered late (the debug hook's `step(n)` hands a frame n ticks of events) would replay
 * effects that have already ended. Types missing here play nothing, or time their effect from the event's tick
 * themselves (the eruption and the splash).
 */
const EFFECT_SECONDS: Partial<Record<GameEvent['type'], number>> = {
  enemyHit: Math.max(HIT_SECONDS, DAMAGE_TEXT_SECONDS),
  enemyKilled: Math.max(DEATH_SECONDS, GOLD_TEXT_SECONDS),
  resourceProduced: GOLD_TEXT_SECONDS,
  projectileMissed: MISS_PUFF_SECONDS,
  towerLanded: TOWER_LAND_SECONDS,
  towerFired: MUZZLE_SECONDS,
};

/** Whether an event's effects would still be playing at `gameTicks`, had they started on its tick. */
function current(event: GameEvent, gameTicks: number): boolean {
  const seconds = EFFECT_SECONDS[event.type];
  return seconds === undefined || (gameTicks - event.tick) * DT < seconds;
}

/**
 * Everything in the scene that belongs to one world: terrain, fog, entity objects, overlay and effects. Nothing on
 * locked ground is drawn: its terrain chunk is hidden and events there play no effect, and the fog covers it.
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
  /** Kept across worlds: one layer, its meshes rebuilt as the fogged regions change. */
  private readonly fog = new FogLayer();
  private readonly reveal = new FogReveal();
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
    this.sync = new EntitySync(scene, this.instances, this.fog);
    this.overlay = new OverlayView(scene);
    this.siteMarkers = new SiteMarkers(scene);
    this.effects = effects;
    scene.add(this.fog.object);
  }

  update(world: WorldReader, frame: RenderFrame): void {
    if (world !== this.world) this.bind(world);
    const gameTicks = selectClock(world).tick + frame.alpha;
    this.updateFog(world, frame.events, gameTicks);
    this.sync.handle(frame.events, selectMap(world).crater);
    const { hovered, selection } = lookedAt(world, frame.overlay);
    this.looked.clear();
    if (hovered !== null) this.looked.add(hovered);
    if (selection !== null) this.looked.add(selection.entity);
    this.fog.beginPresence();
    this.sync.update(world, frame.alpha, this.looked);
    this.fog.endPresence();
    if (this.volcano?.parent === this.scene) {
      const { fill, threshold } = selectVolcano(world);
      setVolcanoFill(this.volcano, fill / threshold);
    }
    this.overlay.update(world, frame.overlay, (entity) => this.sync.objectFor(entity));
    this.siteMarkers.update(world, frame.overlay.placing, frame.realTime);
    const shows = (event: GameEvent): boolean => inSight(world, event) && current(event, gameTicks);
    const shown = frame.events.every(shows) ? frame.events : frame.events.filter(shows);
    this.effects.handle(shown, { crater: selectMap(world).crater, gameTicks });
    this.effects.update(this.advanceGameSeconds(gameTicks));
  }

  /** Draws only the fog `camera` can see; after `update`, with the camera the frame is drawn with. */
  cull(camera: Camera): void {
    this.fog.cull(camera);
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

  /**
   * Fades unlocked regions' fog out, and shows a region's terrain from the moment it unlocks: its ground under the
   * fading fog, and its props, which stand above the fog, fading in with it. Only on a change or during a fade: the
   * bake and the region views aren't free.
   */
  private updateFog(world: WorldReader, events: readonly GameEvent[], gameTicks: number): void {
    this.reveal.handle(events);
    if (!this.reveal.changed(gameTicks)) return;
    const { width, height } = selectMap(world);
    const regions = this.reveal.regions(selectRegions(world), gameTicks);
    this.fog.update(width, height, regions);
    for (const [index, region] of regions.entries()) {
      const chunk = this.terrain?.object.children[index];
      if (chunk === undefined) continue;
      chunk.visible = region.clear > 0;
      for (const part of chunk.children) if (part.name !== GROUND_NAME) setSpawnFade(part, region.clear);
    }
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
    this.reveal.reset();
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

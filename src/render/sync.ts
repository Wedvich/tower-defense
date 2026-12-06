import { Group, type Object3D, Vector3 } from 'three';
import {
  DT,
  Enemy,
  Facing,
  Health,
  Landing,
  MUZZLE_HEIGHT,
  PathProgress,
  Pitch,
  Position,
  PreviousFacing,
  PreviousPitch,
  PreviousPosition,
  Projectile,
  Renderable,
  Speed,
  TOWER_DROP_HEIGHT,
  Tower,
  inFog,
  lerpAngle,
  selectClock,
  type Entity,
  type GameEvent,
  type LandingData,
  type PathProgressData,
  type Point,
  type ProjectileData,
  type SpeedData,
  type WorldReader,
} from '../sim/index.ts';
import { CAMERA_ROTATION } from './camera.ts';
import { boltPose, muzzleTip, type Pose } from './arc.ts';
import { toScene, toSceneYaw } from './coords.ts';
import type { EnemyInstances } from './enemies.ts';
import { fogFade } from './fog.ts';
import { Hops } from './hop.ts';
import { setHealthBarFraction } from './models/healthbar.ts';
import { createModel, setSpawnFade } from './models/index.ts';
import { recoilOffset } from './recoil.ts';
import { WALKERS, type Walker } from './walkers.ts';

const NONE: ReadonlySet<Entity> = new Set();

/** What `EntitySync` needs of the fog: `FogLayer` implements it. */
export interface EnemyFog {
  /** The fog's cover at a sim ground point, 0 (clear) to 1. */
  cover(x: number, y: number): number;
  /** An enemy at a sim ground point is hidden in the fog (`fogFade` 0) this frame, so it glows instead. */
  hidden(x: number, y: number): void;
}

const NO_FOG: EnemyFog = { cover: () => 0, hidden: () => undefined };

/**
 * How far through its drop a landing tower is drawn, in [0, 1]. A pending tower (`elapsedTicks` 0) is at 0. The
 * `Landing` system removes the component one tick after this reaches 1, so the drop ends on a tick boundary.
 */
export function landingProgress({ elapsedTicks, durationTicks }: LandingData, alpha: number): number {
  return Math.min(1, Math.max(0, (elapsedTicks - 1 + alpha) / durationTicks));
}

/** Height above the ground at drop `progress`: ease-in, so it falls faster and faster until it touches down. */
export function dropHeight(progress: number): number {
  return TOWER_DROP_HEIGHT * (1 - progress * progress);
}

/**
 * Height above the ground of a tower with `landing`. A pending tower sits on the ground, where the placement ghost
 * showed it (#145); the drop starts from `TOWER_DROP_HEIGHT` on its first landing tick.
 */
export function landingHeight(landing: LandingData, alpha: number): number {
  if (landing.elapsedTicks === 0) return 0;
  return dropHeight(landingProgress(landing, alpha));
}

/**
 * Distance along the path as drawn at `alpha`. `PathMovement` adds `tilesPerSecond · DT` every tick, and `Leak` removes
 * an enemy on the tick it reaches the end, so the distance a tick ago is exactly that much less: no previous value needs
 * storing. Clamped at 0 for an enemy spawned this tick, which hasn't moved yet.
 */
export function drawnDistance(progress: PathProgressData, speed: SpeedData | undefined, alpha: number): number {
  if (speed === undefined) return progress.distance;
  return Math.max(0, progress.distance - (1 - alpha) * speed.tilesPerSecond * DT);
}

/** Tiles an enemy walks from spawn while it fades in: ≈0.5 s at today's enemy speed (#237). */
export const SPAWN_FADE_TILES = 0.75;

/**
 * How faded in an enemy is drawn, in [0, 1]: from 0 at spawn to 1 once it has walked `SPAWN_FADE_TILES`. From the
 * drawn distance, so it runs on game time like the walk: it holds while paused, speeds up at ×2/×4, and an enemy placed
 * further along the path is fully in from the start.
 */
export function spawnFade(progress: PathProgressData, speed: SpeedData | undefined, alpha: number): number {
  return Math.min(1, drawnDistance(progress, speed, alpha) / SPAWN_FADE_TILES);
}

interface Synced {
  readonly object: Object3D;
  readonly assetId: string;
  /** The model's `barrel` node, if it has one, found once when the model is built. */
  readonly barrel: Object3D | undefined;
  /** The barrel's position as built: its pivot at rest, which recoil slides it back from. */
  readonly barrelRest: Vector3 | undefined;
}

/** An enemy's health bar: a sibling of its model, so it never turns with the model's yaw. */
interface HealthBar {
  readonly bar: Object3D;
  /** The model the bar was built for; a replaced model gets a new bar. */
  readonly model: Object3D;
  /** `healthBarAnchor.position.y`, read once when the bar is built. */
  readonly height: number;
  fraction: number;
}

/** A tower's muzzle as drawn this frame, and the drawn position of the tower it sits on. */
interface Muzzle {
  readonly tower: Point;
  readonly pose: Pose;
}

/** Where the sim launched a bolt from, and the muzzle pose it is drawn leaving from. */
interface Launch {
  readonly from: Point;
  readonly pose: Pose;
}

/**
 * Keeps one Object3D per entity with Position and Renderable under `parent`, except enemies it hands to `instances`
 * (docs/ARCHITECTURE.md, "Instanced enemies"). Renderer-side state, not game state (docs/ARCHITECTURE.md, "Rendering").
 */
export class EntitySync {
  private readonly objects = new Map<Entity, Synced>();
  /** Each projectile's launch: the start of its arc, kept so a bolt first seen on its fire tick keeps the barrel pose. */
  private readonly launches = new Map<Entity, Launch>();
  /** Each tower's muzzle as drawn this frame, for bolts it fired to leave from. */
  private readonly muzzles = new Map<Entity, Muzzle>();
  /** Each tower's last `towerFired` tick, which its barrel recoils from. */
  private readonly fired = new Map<Entity, number>();
  private readonly bars = new Map<Entity, HealthBar>();
  /** Models with no `healthBarAnchor`, so the search for one runs once per model, not every frame. */
  private readonly unanchored = new WeakSet<Object3D>();
  private readonly seen = new Set<Entity>();
  /** Leaked enemies hopping into the crater, drawn through `instances`. */
  private readonly hops = new Hops();
  private readonly target = new Vector3();
  private readonly parent: Object3D;
  private readonly instances: EnemyInstances | undefined;
  private readonly fog: EnemyFog;

  /**
   * Without `instances`, every enemy is drawn as its own object. `fog` hides enemies in the fog and fades them in
   * across its edge (`fogFade`), and is told of each enemy it hides; without it, none is.
   */
  constructor(parent: Object3D, instances?: EnemyInstances, fog: EnemyFog = NO_FOG) {
    this.parent = parent;
    this.instances = instances;
    this.fog = fog;
  }

  /** `fogFade` of an enemy at `drawn`; an enemy it hides is reported to the fog, so each is drawn or glows, not both. */
  private enemyFade(drawn: Point): number {
    const fade = fogFade(this.fog.cover(drawn.x, drawn.y));
    if (fade === 0) this.fog.hidden(drawn.x, drawn.y);
    return fade;
  }

  get size(): number {
    return this.objects.size;
  }

  objectFor(entity: Entity): Object3D | undefined {
    return this.objects.get(entity)?.object;
  }

  /**
   * Takes this frame's events, before `update`: each `towerFired` restarts its tower's recoil from the shot's tick, and
   * each `enemyLeaked` starts a hop into `crater` when the map has one and enemies are instanced. `crater` is
   * `selectMap(world).crater`; it has no default, so a caller can't drop hops by leaving it out.
   */
  handle(events: readonly GameEvent[], crater: Point | null): void {
    if (this.instances !== undefined) this.hops.handle(events, crater);
    for (const event of events) {
      if (event.type === 'towerFired') this.fired.set(event.entity, event.tick);
    }
  }

  /**
   * `alpha` in [0, 1]: how far real time is between the previous tick and the current one. `looked` holds the entities
   * that get a look this frame: an enemy among them is drawn as its own object, not an instance, so it can take one.
   */
  update(world: WorldReader, alpha: number, looked: ReadonlySet<Entity> = NONE): void {
    this.instances?.begin();
    this.seen.clear();
    this.muzzles.clear();
    const { tick } = selectClock(world);
    // Towers first, so a bolt fired this frame can leave from its tower's muzzle as drawn this frame.
    for (const [entity, , , renderable] of world.query(Tower, Position, Renderable)) {
      const drawn = interpolatedPosition(world, entity, alpha);
      const yaw = drawnYaw(world, entity, alpha);
      if (drawn === undefined || yaw === undefined) continue;
      const synced = this.synced(entity, renderable.assetId, false);
      const pitch = drawnPitch(world, entity, alpha);
      this.syncBarrel(synced, pitch, tick + alpha - (this.fired.get(entity) ?? Number.NEGATIVE_INFINITY));
      // The bolt leaves from the muzzle tip at rest, not the recoiled one, so the shot's arc is the sim's.
      this.muzzles.set(entity, { tower: drawn, pose: muzzleTip(drawn, yaw, pitch) });
    }

    for (const [entity, , renderable] of world.query(Position, Renderable)) {
      if (this.instanced(world, entity, renderable.assetId, looked)) {
        // Unseen, so an object it had is removed below.
        this.syncInstance(world, entity, renderable.assetId, alpha);
        continue;
      }
      this.seen.add(entity);
      const projectile = world.get(entity, Projectile);
      const object = this.ensure(entity, renderable.assetId, projectile !== undefined);
      const drawn = interpolatedPosition(world, entity, alpha);
      if (drawn === undefined) continue;

      if (projectile !== undefined) {
        // Progress comes from the drawn (interpolated) sim position, so the bolt glides between ticks.
        const aim = { x: projectile.landX, y: projectile.landY };
        const launch = this.launchOf(entity, drawn, projectile, aim, world, tick);
        const travelled = Math.hypot(drawn.x - launch.from.x, drawn.y - launch.from.y);
        const distance = travelled + Math.hypot(aim.x - drawn.x, aim.y - drawn.y);
        const pose = boltPose(launch.pose, aim, distance > 0 ? travelled / distance : 1);
        object.position.copy(toScene(pose.x, pose.y, pose.height, this.target));
        // Euler order XYZ pitches about the model's own z (nose along +x) before yawing it.
        object.rotation.set(0, toSceneYaw(pose.yaw), pose.pitch);
        // Nothing over locked ground is drawn, at any height: a shot at range flies on into the fog unseen.
        object.visible = !inFog(world, pose);
        continue;
      }

      // An enemy goes by the fog as drawn, so it fades in across the edge; anything else by the sim's fog.
      const enemy = world.has(entity, Enemy);
      const fog = enemy ? this.enemyFade(drawn) : 1;
      object.visible = enemy ? fog > 0 : !inFog(world, drawn);
      const landing = world.get(entity, Landing);
      const height = landing === undefined ? 0 : landingHeight(landing, alpha);
      object.position.copy(toScene(drawn.x, drawn.y, height, this.target));
      const yaw = drawnYaw(world, entity, alpha);
      if (yaw !== undefined) object.rotation.set(0, toSceneYaw(yaw), 0);
      const walker = WALKERS.get(renderable.assetId);
      if (walker !== undefined) syncWalk(world, entity, object, walker, alpha);
      const bar = this.syncHealthBar(world, entity, object, drawn);
      if (bar !== undefined) bar.visible = object.visible;
      this.syncSpawnFade(world, entity, alpha, object, bar, fog);
    }
    for (const [entity, { object }] of this.objects) {
      if (this.seen.has(entity)) continue;
      this.parent.remove(object);
      this.objects.delete(entity);
      this.launches.delete(entity);
      this.fired.delete(entity);
      this.removeBar(entity);
    }
    this.syncHops(tick + alpha);
    this.instances?.end();
  }

  /** Draws each running hop as an instance; a hop whose type has no instanced parts isn't drawn, as if it vanished. */
  private syncHops(gameTicks: number): void {
    const instances = this.instances;
    if (instances === undefined) return;
    this.hops.each(gameTicks, ({ entity, assetId }, pose) => {
      if (instances.accepts(assetId)) instances.setHop(entity, assetId, pose);
    });
  }

  /** Removes every object and empties the instances, e.g. when a new world replaces the old one. */
  clear(): void {
    this.instances?.reset();
    this.hops.clear();
    for (const { object } of this.objects.values()) this.parent.remove(object);
    this.objects.clear();
    this.launches.clear();
    this.fired.clear();
    for (const { bar } of this.bars.values()) this.parent.remove(bar);
    this.bars.clear();
  }

  private instanced(world: WorldReader, entity: Entity, assetId: string, looked: ReadonlySet<Entity>): boolean {
    if (this.instances === undefined || looked.has(entity) || !world.has(entity, Enemy)) return false;
    return this.instances.accepts(assetId);
  }

  /** Draws an enemy as instances, from the same pose, walk, fade and health an object would get. */
  private syncInstance(world: WorldReader, entity: Entity, assetId: string, alpha: number): void {
    const drawn = interpolatedPosition(world, entity, alpha);
    if (drawn === undefined || this.instances === undefined) return;
    const fog = this.enemyFade(drawn);
    // Hidden in the fog: no slot, so no bar and nothing for the raycast to hit.
    if (fog === 0) return;
    const progress = world.get(entity, PathProgress);
    const speed = world.get(entity, Speed);
    const health = world.get(entity, Health);
    this.instances.set(entity, assetId, {
      x: drawn.x,
      y: drawn.y,
      lift: 0,
      yaw: drawnYaw(world, entity, alpha) ?? 0,
      walked: progress === undefined ? undefined : drawnDistance(progress, speed, alpha),
      fade: (progress === undefined ? 1 : spawnFade(progress, speed, alpha)) * fog,
      health: health === undefined ? undefined : health.current / health.max,
    });
  }

  /** The entity's health bar, if it has one. */
  healthBarFor(entity: Entity): Object3D | undefined {
    return this.bars.get(entity)?.bar;
  }

  /**
   * Pitches the barrel about its pivot and slides it back along its pitched axis by the recoil `sinceShot` ticks of
   * game time after the tower's last shot. Game time, so it holds while paused and a shot from an earlier tick of a
   * ×2/×4 frame is already partway back.
   */
  private syncBarrel({ barrel, barrelRest }: Synced, pitch: number, sinceShot: number): void {
    if (barrel === undefined || barrelRest === undefined) return;
    barrel.rotation.z = pitch;
    const kick = recoilOffset(sinceShot);
    barrel.position.set(barrelRest.x - kick * Math.cos(pitch), barrelRest.y - kick * Math.sin(pitch), barrelRest.z);
  }

  /**
   * Fades a path walker and its bar in from spawn, times `fog` (`fogFade`) as it crosses the fog's edge. Runs
   * before `OverlayView` sets this frame's look, so a fading enemy is always faded then selected or hovered, never the
   * other way round (#239). Once fully in, `setSpawnFade(…, 1)` on an unfaded object is a no-op, so it draws exactly
   * as before.
   */
  private syncSpawnFade(
    world: WorldReader,
    entity: Entity,
    alpha: number,
    model: Object3D,
    bar: Object3D | undefined,
    fog: number,
  ): void {
    const progress = world.get(entity, PathProgress);
    const amount = (progress === undefined ? 1 : spawnFade(progress, world.get(entity, Speed), alpha)) * fog;
    setSpawnFade(model, amount);
    if (bar !== undefined) setSpawnFade(bar, amount);
  }

  /**
   * Puts the entity's bar at its anchor height over `drawn`, facing the camera, and refills it when health changed.
   * Returns the bar, if the entity has one.
   */
  private syncHealthBar(world: WorldReader, entity: Entity, model: Object3D, drawn: Point): Object3D | undefined {
    const health = world.get(entity, Health);
    if (health === undefined) {
      this.removeBar(entity);
      return undefined;
    }
    const entry = this.barOf(entity, model);
    if (entry === undefined) return undefined;
    entry.bar.position.copy(toScene(drawn.x, drawn.y, entry.height, this.target));
    const fraction = health.current / health.max;
    // Recolouring writes the fill's material; skip it on the many frames health hasn't moved.
    if (fraction !== entry.fraction) {
      setHealthBarFraction(entry.bar, fraction);
      entry.fraction = fraction;
    }
    return entry.bar;
  }

  private barOf(entity: Entity, model: Object3D): HealthBar | undefined {
    const existing = this.bars.get(entity);
    if (existing !== undefined && existing.model === model) return existing;
    this.removeBar(entity);
    if (this.unanchored.has(model)) return undefined;
    const anchor = model.getObjectByName('healthBarAnchor');
    if (anchor === undefined) {
      this.unanchored.add(model);
      return undefined;
    }
    const bar = createModel('indicator.healthbar');
    // The iso camera never turns, so facing it is a fixed rotation, set once.
    bar.rotation.copy(CAMERA_ROTATION);
    this.parent.add(bar);
    // NaN never equals itself, so the first sync always sets the fill.
    const entry: HealthBar = { bar, model, height: anchor.position.y, fraction: Number.NaN };
    this.bars.set(entity, entry);
    return entry;
  }

  /** Drops the entity's bar. Its fill material is left to GC: disposing it would recompile the shared shader. */
  private removeBar(entity: Entity): void {
    const entry = this.bars.get(entity);
    if (entry === undefined) return;
    this.parent.remove(entry.bar);
    this.bars.delete(entity);
  }

  /**
   * A bolt's arc starts at its tower's muzzle tip, and progress along it is measured from the tower, where the sim
   * spawned it. That holds however late render first sees the bolt (#160), so its arc is the same whether it was drawn
   * from launch or first seen mid-flight, e.g. after ticks run without frames. First seen on its fire tick, it leaves
   * the barrel as drawn, so the shot comes out of the barrel seamlessly. First seen later (×2, ×4, a debug step), the
   * barrel may have turned or pitched to a new target since, so the launch is rebuilt from the sim: the tower's facing
   * and barrel pitch at the fire tick, which is the barrel render drew at the end of that tick.
   * Without its tower it leaves level from where it is first seen.
   */
  private launchOf(
    entity: Entity,
    drawn: Point,
    projectile: ProjectileData,
    aim: Point,
    world: WorldReader,
    tick: number,
  ): Launch {
    const existing = this.launches.get(entity);
    if (existing !== undefined) return existing;
    const launch = this.newLaunch(entity, drawn, projectile, aim, world, tick);
    this.launches.set(entity, launch);
    return launch;
  }

  private newLaunch(
    entity: Entity,
    drawn: Point,
    projectile: ProjectileData,
    aim: Point,
    world: WorldReader,
    tick: number,
  ): Launch {
    const muzzle = this.muzzles.get(projectile.source);
    if (muzzle === undefined) {
      const yaw = drawnYaw(world, entity, 0) ?? Math.atan2(aim.y - drawn.y, aim.x - drawn.x);
      return { from: drawn, pose: { x: drawn.x, y: drawn.y, height: MUZZLE_HEIGHT, yaw, pitch: 0 } };
    }
    const from = muzzle.tower;
    if (projectile.launchTick >= tick) return { from, pose: muzzle.pose };
    return { from, pose: muzzleTip(from, projectile.launchAngle, projectile.launchPitch) };
  }

  private ensure(entity: Entity, assetId: string, projectile: boolean): Object3D {
    return this.synced(entity, assetId, projectile).object;
  }

  private synced(entity: Entity, assetId: string, projectile: boolean): Synced {
    const existing = this.objects.get(entity);
    if (existing !== undefined && existing.assetId === assetId) return existing;
    if (existing !== undefined) this.parent.remove(existing.object);
    const object = projectile ? centredPivot(createModel(assetId)) : createModel(assetId);
    this.parent.add(object);
    const barrel = object.getObjectByName('barrel');
    const entry: Synced = { object, assetId, barrel, barrelRest: barrel?.position.clone() };
    this.objects.set(entity, entry);
    return entry;
  }
}

/** Steps a walker's feet by the distance it has walked, so they keep pace with its speed and hold while paused. */
function syncWalk(world: WorldReader, entity: Entity, model: Object3D, walker: Walker, alpha: number): void {
  const progress = world.get(entity, PathProgress);
  if (progress === undefined) return;
  walker.setWalkPhase(model, drawnDistance(progress, world.get(entity, Speed), alpha) / walker.stride);
}

function drawnYaw(world: WorldReader, entity: Entity, alpha: number): number | undefined {
  const facing = world.get(entity, Facing);
  if (facing === undefined) return undefined;
  const previous = world.get(entity, PreviousFacing) ?? facing;
  return lerpAngle(previous.angle, facing.angle, alpha);
}

/** The sim's barrel pitch, interpolated like Facing; level for an entity without one. */
function drawnPitch(world: WorldReader, entity: Entity, alpha: number): number {
  const pitch = world.get(entity, Pitch);
  if (pitch === undefined) return 0;
  const previous = world.get(entity, PreviousPitch) ?? pitch;
  return previous.angle + (pitch.angle - previous.angle) * alpha;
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

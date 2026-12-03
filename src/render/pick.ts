import { type Camera, type Intersection, type Object3D, Raycaster, Vector2, Vector3 } from 'three';
import { Deposit, extractorAt, inFog, isSelectable, Position, Selectable, selectMap, type Entity, type Point, type WorldReader } from '../sim/index.ts';
import { fromScene, toScene } from './coords.ts';
import type { InstanceHit } from './enemies.ts';

/** Instanced enemies under a ray, which have no object to raycast: `EnemyInstances.raycast`. */
export type InstancedPick = (raycaster: Raycaster) => InstanceHit | null;

const noInstances: InstancedPick = () => null;

export interface Pick {
  /**
   * Nearest Selectable entity under the cursor: a mesh hit first, else the Selectable entity standing on `tile`. A mine
   * wins over the deposit under it. Entities in the fog (`inFog`) are skipped as if absent, so this is exactly what
   * `select` accepts.
   */
  readonly entity: Entity | null;
  /** Integer tile under the cursor on the ground plane; null off the map. */
  readonly tile: Point | null;
}

export interface ClientPoint {
  readonly clientX: number;
  readonly clientY: number;
}

/** The canvas's client rectangle; `DOMRect` fits. */
export interface ClientRect {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

/** Scratch objects: picking runs at most a couple of times per frame, so one set is enough. */
const raycaster = new Raycaster();
const ndc = new Vector2();
const scratch = new Vector3();
const hits: Intersection[] = [];

/**
 * Read-only: what lies under a client point. Raycasts against the objects of Selectable entities as drawn last
 * frame (their world matrices from the last render) and against `instanced` enemies, the nearer hit winning, and
 * intersects the ground at y = 0 analytically.
 */
export function pickAt(
  world: WorldReader,
  objectFor: (entity: Entity) => Object3D | undefined,
  camera: Camera,
  rect: ClientRect,
  point: ClientPoint,
  instanced: InstancedPick = noInstances,
): Pick {
  castRay(camera, rect, point);
  const tile = groundTile(selectMap(world));
  const entity = hitEntity(world, objectFor, instanced) ?? entityOnTile(world, tile);
  return { entity: entity === null ? null : mineOver(world, entity), tile };
}

/** The unbounded ground point (y = 0) under a client point; null if the ray never meets the ground. */
export function groundAt(camera: Camera, rect: ClientRect, point: ClientPoint): Point | null {
  castRay(camera, rect, point);
  return groundPoint();
}

/** Sim ground point (plus elevation) to client pixels within `rect`. */
export function projectTo(camera: Camera, rect: ClientRect, x: number, y: number, elevation = 0): ClientPoint {
  const projected = toScene(x, y, elevation, scratch).project(camera);
  return {
    clientX: rect.left + ((projected.x + 1) / 2) * rect.width,
    clientY: rect.top + ((1 - projected.y) / 2) * rect.height,
  };
}

function hitEntity(
  world: WorldReader,
  objectFor: (entity: Entity) => Object3D | undefined,
  instanced: InstancedPick,
): Entity | null {
  const instance = instanced(raycaster);
  const selectable = instance !== null && isSelectable(world, instance.entity);
  let nearest: Entity | null = selectable ? instance.entity : null;
  let distance = selectable ? instance.distance : Infinity;
  for (const [entity] of world.query(Selectable)) {
    const object = objectFor(entity);
    if (object === undefined || !isSelectable(world, entity)) continue;
    hits.length = 0;
    // Sorted nearest first, so only the first hit matters.
    const [hit] = raycaster.intersectObject(object, true, hits);
    if (hit !== undefined && hit.distance < distance) {
      nearest = entity;
      distance = hit.distance;
    }
  }
  return nearest;
}

/** The ground point under normalized device coordinates (`-1..1`, y up); null if the ray never meets the ground. */
export function groundAtNdc(camera: Camera, x: number, y: number): Point | null {
  raycaster.setFromCamera(ndc.set(x, y), camera);
  return groundPoint();
}

function castRay(camera: Camera, rect: ClientRect, point: ClientPoint): void {
  ndc.set(((point.clientX - rect.left) / rect.width) * 2 - 1, -((point.clientY - rect.top) / rect.height) * 2 + 1);
  raycaster.setFromCamera(ndc, camera);
}

/** Where the last cast ray meets the ground. */
function groundPoint(): Point | null {
  const { ray } = raycaster;
  // Parallel to the ground, or pointing away from it: never meets it.
  if (ray.direction.y >= 0) return null;
  const { x, y } = fromScene(ray.at(-ray.origin.y / ray.direction.y, scratch));
  return { x, y };
}

function groundTile(map: { readonly width: number; readonly height: number }): Point | null {
  const ground = groundPoint();
  if (ground === null) return null;
  const x = Math.floor(ground.x);
  const y = Math.floor(ground.y);
  if (x < 0 || y < 0 || x >= map.width || y >= map.height) return null;
  return { x, y };
}

/** Thin parts of a tower are a small target from the iso camera, so its whole tile counts. */
function entityOnTile(world: WorldReader, tile: Point | null): Entity | null {
  if (tile === null) return null;
  // One region holds the whole tile, so the tile decides the fog for everything standing on it.
  if (inFog(world, tile)) return null;
  for (const [entity, position] of world.query(Position, Selectable)) {
    if (Math.floor(position.x) === tile.x && Math.floor(position.y) === tile.y) return entity;
  }
  return null;
}

/** The deposit's mesh pokes out around the mine's, and both share a tile, so a mined deposit hands over to its mine. */
function mineOver(world: WorldReader, entity: Entity): Entity {
  const deposit = world.has(entity, Deposit) ? world.get(entity, Position) : undefined;
  if (deposit === undefined) return entity;
  const mine = extractorAt(world, { x: Math.floor(deposit.x), y: Math.floor(deposit.y) });
  return mine !== undefined && world.has(mine, Selectable) ? mine : entity;
}

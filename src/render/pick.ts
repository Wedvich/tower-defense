import { type Camera, type Intersection, type Object3D, Raycaster, Vector2, Vector3 } from 'three';
import { Deposit, Extractor, MAP_HEIGHT, MAP_WIDTH, Position, Selectable, type Entity, type Point, type WorldReader } from '../sim/index.ts';
import { fromScene, toScene } from './coords.ts';

export interface Pick {
  /**
   * Nearest Selectable entity under the cursor: a mesh hit first, else the Selectable entity standing on `tile`. A mine
   * wins over the deposit under it.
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
 * frame (their world matrices from the last render), and intersects the ground at y = 0 analytically.
 */
export function pickAt(
  world: WorldReader,
  objectFor: (entity: Entity) => Object3D | undefined,
  camera: Camera,
  rect: ClientRect,
  point: ClientPoint,
): Pick {
  ndc.set(((point.clientX - rect.left) / rect.width) * 2 - 1, -((point.clientY - rect.top) / rect.height) * 2 + 1);
  raycaster.setFromCamera(ndc, camera);
  const tile = groundTile(raycaster);
  const entity = hitEntity(world, objectFor) ?? entityOnTile(world, tile);
  return { entity: entity === null ? null : mineOver(world, entity), tile };
}

/** Sim ground point (plus elevation) to client pixels within `rect`. */
export function projectTo(camera: Camera, rect: ClientRect, x: number, y: number, elevation = 0): ClientPoint {
  const projected = toScene(x, y, elevation, scratch).project(camera);
  return {
    clientX: rect.left + ((projected.x + 1) / 2) * rect.width,
    clientY: rect.top + ((1 - projected.y) / 2) * rect.height,
  };
}

function hitEntity(world: WorldReader, objectFor: (entity: Entity) => Object3D | undefined): Entity | null {
  let nearest: Entity | null = null;
  let distance = Infinity;
  for (const [entity] of world.query(Selectable)) {
    const object = objectFor(entity);
    if (object === undefined) continue;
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

function groundTile({ ray }: Raycaster): Point | null {
  // Parallel to the ground, or pointing away from it: never meets it.
  if (ray.direction.y >= 0) return null;
  const ground = fromScene(ray.at(-ray.origin.y / ray.direction.y, scratch));
  const x = Math.floor(ground.x);
  const y = Math.floor(ground.y);
  if (x < 0 || y < 0 || x >= MAP_WIDTH || y >= MAP_HEIGHT) return null;
  return { x, y };
}

/** Thin parts of a tower are a small target from the iso camera, so its whole tile counts. */
function entityOnTile(world: WorldReader, tile: Point | null): Entity | null {
  if (tile === null) return null;
  for (const [entity, position] of world.query(Position, Selectable)) {
    if (Math.floor(position.x) === tile.x && Math.floor(position.y) === tile.y) return entity;
  }
  return null;
}

/** The deposit's mesh pokes out around the mine's, and both share a tile, so a mined deposit hands over to its mine. */
function mineOver(world: WorldReader, entity: Entity): Entity {
  const deposit = world.has(entity, Deposit) ? world.get(entity, Position) : undefined;
  if (deposit === undefined) return entity;
  for (const [mine, , position] of world.query(Extractor, Position)) {
    if (!world.has(mine, Selectable)) continue;
    if (Math.floor(position.x) === Math.floor(deposit.x) && Math.floor(position.y) === Math.floor(deposit.y)) return mine;
  }
  return entity;
}

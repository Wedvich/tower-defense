import { type Object3D, Raycaster, Scene, Vector2 } from 'three';
import { describe, expect, it } from 'vitest';
import {
  Health,
  MAP_HEIGHT,
  MAP_WIDTH,
  Position,
  Selectable,
  createWorld,
  selectPath,
  serialize,
  setupGame,
  step,
  type Entity,
  type World,
} from '../sim/index.ts';
import { createIsoCamera } from './camera.ts';
import { pickAt, projectTo, type ClientPoint, type Pick } from './pick.ts';
import { EntitySync } from './sync.ts';

const RECT = { left: 40, top: 20, width: 800, height: 600 } as const;

interface Fixture {
  readonly world: World;
  readonly tower: Entity;
  /** Syncs and updates world matrices, as a rendered frame would. */
  draw(): void;
  pick(point: ClientPoint): Pick;
  project(x: number, y: number, elevation?: number): ClientPoint;
  /** Whether a ray through `point` hits the object drawn for `entity`, bypassing pick's fallback. */
  rayHits(entity: Entity, point: ClientPoint): boolean;
}

function fixture(): Fixture {
  const world = createWorld({ seed: 1 });
  setupGame(world);
  const [selectable] = [...world.query(Selectable)];
  if (selectable === undefined) throw new Error('setupGame made no Selectable tower');
  const scene = new Scene();
  const sync = new EntitySync(scene);
  const iso = createIsoCamera(MAP_WIDTH, MAP_HEIGHT);
  iso.resize(RECT.width, RECT.height);
  const objectOf = (entity: Entity): Object3D => {
    const object = sync.objectFor(entity);
    if (object === undefined) throw new Error(`no object for ${entity}`);
    return object;
  };
  const draw = (): void => {
    sync.update(world, 0);
    scene.updateMatrixWorld();
  };
  draw();
  return {
    world,
    tower: selectable[0],
    draw,
    pick: (point) => pickAt(world, (entity) => sync.objectFor(entity), iso.camera, RECT, point),
    project: (x, y, elevation) => projectTo(iso.camera, RECT, x, y, elevation),
    rayHits(entity, point) {
      const raycaster = new Raycaster();
      const ndc = new Vector2(
        ((point.clientX - RECT.left) / RECT.width) * 2 - 1,
        -((point.clientY - RECT.top) / RECT.height) * 2 + 1,
      );
      raycaster.setFromCamera(ndc, iso.camera);
      return raycaster.intersectObject(objectOf(entity), true).length > 0;
    },
  };
}

describe('pickAt', () => {
  it('returns the starting tower at its projected position', () => {
    const game = fixture();
    expect(game.pick(game.project(6.5, 6.5)).entity).toBe(game.tower);
  });

  it('returns the tower when the cursor is over its model, even where the ground below is another tile', () => {
    const game = fixture();
    // The muzzle housing; the ray carries on to the ground on a tile behind the tower.
    const point = game.project(6.5, 6.5, 0.95);
    expect(game.rayHits(game.tower, point)).toBe(true);
    const pick = game.pick(point);
    expect(pick.entity).toBe(game.tower);
    expect(pick.tile).not.toEqual({ x: 6, y: 6 });
  });

  it("falls back to the tower standing on the tile when the cursor misses the tower's model", () => {
    const game = fixture();
    // The tile corner nearest the camera, outside the plinth.
    const point = game.project(6.95, 6.95);
    expect(game.rayHits(game.tower, point)).toBe(false);
    expect(game.pick(point)).toEqual({ entity: game.tower, tile: { x: 6, y: 6 } });
  });

  it('returns no entity over an enemy, because enemies are not Selectable', () => {
    const game = fixture();
    let enemy: Entity | undefined;
    for (let tick = 0; tick < 600 && enemy === undefined; tick++) {
      step(game.world);
      [enemy] = [...game.world.query(Health)].map(([entity]) => entity);
    }
    if (enemy === undefined) throw new Error('no enemy spawned');
    game.draw();
    const position = game.world.get(enemy, Position);
    if (position === undefined) throw new Error('enemy has no Position');

    const point = game.project(position.x, position.y, 0.3);
    expect(game.rayHits(enemy, point)).toBe(true);
    expect(game.pick(point).entity).toBeNull();
  });

  it("returns empty grass's tile and no entity", () => {
    const game = fixture();
    const path = new Set(selectPath(game.world).tiles.map(({ x, y }) => `${x},${y}`));
    const grass = { x: 1, y: 1 };
    expect(path.has(`${grass.x},${grass.y}`)).toBe(false);

    expect(game.pick(game.project(grass.x + 0.5, grass.y + 0.5))).toEqual({ entity: null, tile: grass });
  });

  it('returns no tile off the map', () => {
    const game = fixture();
    expect(game.pick(game.project(-2, -2))).toEqual({ entity: null, tile: null });
    expect(game.pick(game.project(MAP_WIDTH + 1, 3))).toEqual({ entity: null, tile: null });
    expect(game.pick({ clientX: RECT.left + 1, clientY: RECT.top + 1 }).tile).toBeNull();
  });

  it('writes nothing to the world', () => {
    const game = fixture();
    const before = serialize(game.world);
    game.pick(game.project(6.5, 6.5));
    game.pick(game.project(1.5, 1.5));
    expect(serialize(game.world)).toBe(before);
  });
});

describe('projectTo', () => {
  it('puts the map centre at the centre of the client rect', () => {
    const game = fixture();
    const centre = game.project(MAP_WIDTH / 2, MAP_HEIGHT / 2);
    expect(centre.clientX).toBeCloseTo(RECT.left + RECT.width / 2);
    expect(centre.clientY).toBeCloseTo(RECT.top + RECT.height / 2);
  });
});

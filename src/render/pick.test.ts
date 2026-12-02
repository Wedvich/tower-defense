import { type Object3D, Raycaster, Scene, Vector2 } from 'three';
import { describe, expect, it } from 'vitest';
import {
  Deposit,
  Extractor,
  Health,
  Position,
  Selectable,
  Tower,
  createWorld,
  enqueueCommand,
  selectMap,
  serialize,
  setupGame,
  step,
  type Entity,
  type Point,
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
  /** `project` for a point of the old 16×13 field, which is now the start region's core (#285). */
  projectField(x: number, y: number, elevation?: number): ClientPoint;
  /** Integer tile `(x, y)` of the old field, in world tiles. */
  fieldTile(x: number, y: number): Point;
  /** Reframes the camera on `area`, in world tiles. */
  frame(area: { x: number; y: number; width: number; height: number }): void;
  /** Whether a ray through `point` hits the object drawn for `entity`, bypassing pick's fallback. */
  rayHits(entity: Entity, point: ClientPoint): boolean;
}

function fixture(): Fixture {
  const world = createWorld({ seed: 1 });
  setupGame(world);
  const [selectable] = [...world.query(Tower, Selectable)];
  if (selectable === undefined) throw new Error('setupGame made no Selectable tower');
  const scene = new Scene();
  const sync = new EntitySync(scene);
  const map = selectMap(world);
  const core = map.regions[map.start]?.core;
  if (core === undefined) throw new Error('the map has no start region');
  const iso = createIsoCamera(1, 1);
  iso.resize(RECT.width, RECT.height);
  // As the renderer does: the start region's core fills the view.
  iso.frame({ x: core.x, y: core.y, width: core.size, height: core.size });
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
    projectField: (x, y, elevation) => projectTo(iso.camera, RECT, core.x + x, core.y + y, elevation),
    fieldTile: (x, y) => ({ x: core.x + x, y: core.y + y }),
    frame: (area) => iso.frame(area),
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
    expect(game.pick(game.projectField(6.5, 6.5)).entity).toBe(game.tower);
  });

  it('returns the tower when the cursor is over its model, even where the ground below is another tile', () => {
    const game = fixture();
    // The muzzle housing; the ray carries on to the ground on a tile behind the tower.
    const point = game.projectField(6.5, 6.5, 0.95);
    expect(game.rayHits(game.tower, point)).toBe(true);
    const pick = game.pick(point);
    expect(pick.entity).toBe(game.tower);
    expect(pick.tile).not.toEqual(game.fieldTile(6, 6));
  });

  it("falls back to the tower standing on the tile when the cursor misses the tower's model", () => {
    const game = fixture();
    // The tile corner nearest the camera, outside the plinth.
    const point = game.projectField(6.95, 6.95);
    expect(game.rayHits(game.tower, point)).toBe(false);
    expect(game.pick(point)).toEqual({ entity: game.tower, tile: game.fieldTile(6, 6) });
  });

  it('returns an enemy when the cursor is over its model', () => {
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
    expect(game.pick(point).entity).toBe(enemy);
  });

  it("returns empty grass's tile and no entity", () => {
    const game = fixture();
    const path = new Set(selectMap(game.world).lanes.flatMap(({ tiles }) => tiles.map(({ x, y }) => `${x},${y}`)));
    const grass = game.fieldTile(1, 1);
    expect(path.has(`${grass.x},${grass.y}`)).toBe(false);

    expect(game.pick(game.project(grass.x + 0.5, grass.y + 0.5))).toEqual({ entity: null, tile: grass });
  });

  it('returns no tile off the map', () => {
    const game = fixture();
    const { width, height } = selectMap(game.world);
    game.frame({ x: 0, y: 0, width, height });
    expect(game.pick(game.project(-2, -2))).toEqual({ entity: null, tile: null });
    expect(game.pick(game.project(width + 1, 3))).toEqual({ entity: null, tile: null });
    expect(game.pick(game.project(3, height + 0.5))).toEqual({ entity: null, tile: null });
    expect(game.pick({ clientX: RECT.left + 1, clientY: RECT.top + 1 }).tile).toBeNull();
  });

  it('picks tiles over the whole map, not just the start region', () => {
    const game = fixture();
    const { width, height } = selectMap(game.world);
    game.frame({ x: 0, y: 0, width, height });
    expect(game.pick(game.project(0.5, 0.5)).tile).toEqual({ x: 0, y: 0 });
    expect(game.pick(game.project(width - 0.5, height - 0.5)).tile).toEqual({ x: width - 1, y: height - 1 });
    expect(game.pick(game.project(width - 0.5, 0.5)).tile).toEqual({ x: width - 1, y: 0 });
  });

  it('writes nothing to the world', () => {
    const game = fixture();
    const before = serialize(game.world);
    game.pick(game.projectField(6.5, 6.5));
    game.pick(game.projectField(1.5, 1.5));
    expect(serialize(game.world)).toBe(before);
  });
});

describe('pickAt on a deposit', () => {
  function only(world: World, def: typeof Deposit | typeof Extractor): Entity {
    const [[entity] = [], ...more] = [...world.query(def)];
    if (entity === undefined || more.length > 0) throw new Error(`expected one ${def.name}`);
    return entity;
  }

  function depositTile(world: World): Point {
    const position = world.get(only(world, Deposit), Position);
    if (position === undefined) throw new Error('deposit has no Position');
    return { x: Math.floor(position.x), y: Math.floor(position.y) };
  }

  function buildMine(game: Fixture): Entity {
    const tile = depositTile(game.world);
    enqueueCommand(game.world, { type: 'placeMine', x: tile.x, y: tile.y });
    step(game.world);
    game.draw();
    return only(game.world, Extractor);
  }

  /** A grid of points over the deposit's tile, at ground level and just above it. */
  function tilePoints(game: Fixture): ClientPoint[] {
    const tile = depositTile(game.world);
    const points: ClientPoint[] = [];
    for (let i = 0; i <= 10; i++) {
      for (let j = 0; j <= 10; j++) {
        for (const elevation of [0, 0.1]) points.push(game.project(tile.x + 0.02 + i * 0.096, tile.y + 0.02 + j * 0.096, elevation));
      }
    }
    return points;
  }

  function find(points: readonly ClientPoint[], matches: (point: ClientPoint) => boolean, what: string): ClientPoint {
    const point = points.find(matches);
    if (point === undefined) throw new Error(`no point ${what}`);
    return point;
  }

  it("selects a free deposit on its model and on its bare tile", () => {
    const game = fixture();
    const deposit = only(game.world, Deposit);
    const tile = depositTile(game.world);
    const points = tilePoints(game);
    const onModel = find(points, (point) => game.rayHits(deposit, point), 'on the deposit');
    const bare = find(points, (point) => !game.rayHits(deposit, point) && game.pick(point).tile?.x === tile.x && game.pick(point).tile?.y === tile.y, 'on the bare tile');

    expect(game.pick(onModel).entity).toBe(deposit);
    expect(game.pick(bare)).toEqual({ entity: deposit, tile });
  });

  it("selects the mine over the deposit under it: on the mine's model, on the deposit's model and on the bare tile", () => {
    const game = fixture();
    const deposit = only(game.world, Deposit);
    const tile = depositTile(game.world);
    const mine = buildMine(game);
    const points = tilePoints(game);
    const onTile = (point: ClientPoint): boolean => game.pick(point).tile?.x === tile.x && game.pick(point).tile?.y === tile.y;
    const onMine = find(points, (point) => game.rayHits(mine, point), "on the mine");
    const onDepositOnly = find(points, (point) => game.rayHits(deposit, point) && !game.rayHits(mine, point), 'on the deposit only');
    const bare = find(points, (point) => !game.rayHits(deposit, point) && !game.rayHits(mine, point) && onTile(point), 'on the bare tile');

    expect(game.pick(onMine).entity).toBe(mine);
    expect(game.pick(onDepositOnly).entity).toBe(mine);
    expect(game.pick(bare)).toEqual({ entity: mine, tile });
  });

  it('still picks the tower as before once a mine stands', () => {
    const game = fixture();
    buildMine(game);
    expect(game.pick(game.projectField(6.5, 6.5)).entity).toBe(game.tower);
  });
});

describe('projectTo', () => {
  it("puts the start core's centre at the centre of the client rect", () => {
    const game = fixture();
    const centre = game.projectField(8, 8);
    expect(centre.clientX).toBeCloseTo(RECT.left + RECT.width / 2);
    expect(centre.clientY).toBeCloseTo(RECT.top + RECT.height / 2);
  });
});

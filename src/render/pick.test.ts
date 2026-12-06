import { type Camera, type Object3D, Raycaster, Scene, Vector2 } from 'three';
import { describe, expect, it } from 'vitest';
import {
  Deposit,
  Extractor,
  Health,
  inFog,
  Position,
  PreviousPosition,
  Renderable,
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
import { CAMERA_MARGIN, CAMERA_PITCH, createIsoCamera } from './camera.ts';
import { groundAt, pickAt, projectTo, type ClientPoint, type Pick } from './pick.ts';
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
  /** Zooms out until the whole map is on screen, as `Renderer.render` would for such a view. */
  showWholeMap(): void;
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
  const iso = createIsoCamera();
  iso.fit(core.size);
  // The default view, as main.ts starts it: the start region's core fills the screen.
  iso.apply({ center: { x: core.x + core.size / 2, y: core.y + core.size / 2 }, zoom: 1 }, RECT.width, RECT.height);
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
    showWholeMap() {
      const center = { x: map.width / 2, y: map.height / 2 };
      iso.apply({ center, zoom: core.size / Math.max(map.width, map.height) }, RECT.width, RECT.height);
    },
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

/** Steps until the first enemy has spawned, and returns it. */
function firstEnemy(game: Fixture): Entity {
  for (let tick = 0; tick < 600; tick++) {
    step(game.world);
    const [enemy] = [...game.world.query(Health)].map(([entity]) => entity);
    if (enemy !== undefined) return enemy;
  }
  throw new Error('no enemy spawned');
}

/** Stands `entity` still at `at` and draws it there. */
function moveTo(game: Fixture, entity: Entity, at: Point): void {
  game.world.add(entity, Position, { ...at });
  game.world.add(entity, PreviousPosition, { ...at });
  game.draw();
}

describe('pickAt', () => {
  it('returns the starting tower at its projected position', () => {
    const game = fixture();
    expect(game.pick(game.projectField(1.5, 10.5)).entity).toBe(game.tower);
  });

  it('returns the tower when the cursor is over its model, even where the ground below is another tile', () => {
    const game = fixture();
    // The muzzle housing; the ray carries on to the ground on a tile behind the tower.
    const point = game.projectField(1.5, 10.5, 0.95);
    expect(game.rayHits(game.tower, point)).toBe(true);
    const pick = game.pick(point);
    expect(pick.entity).toBe(game.tower);
    expect(pick.tile).not.toEqual(game.fieldTile(1, 10));
  });

  it("falls back to the tower standing on the tile when the cursor misses the tower's model", () => {
    const game = fixture();
    // The tile corner nearest the camera, outside the plinth.
    const point = game.projectField(1.95, 10.95);
    expect(game.rayHits(game.tower, point)).toBe(false);
    expect(game.pick(point)).toEqual({ entity: game.tower, tile: game.fieldTile(1, 10) });
  });

  it('returns an enemy when the cursor is over its model', () => {
    const game = fixture();
    const enemy = firstEnemy(game);
    // It spawns in the fog, where nothing picks (#455): stand it in the start region, on the west lane's row.
    const position = game.fieldTile(4.5, 7.5);
    moveTo(game, enemy, position);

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
    game.showWholeMap();
    expect(game.pick(game.project(-2, -2))).toEqual({ entity: null, tile: null });
    expect(game.pick(game.project(width + 1, 3))).toEqual({ entity: null, tile: null });
    expect(game.pick(game.project(3, height + 0.5))).toEqual({ entity: null, tile: null });
    expect(game.pick({ clientX: RECT.left + 1, clientY: RECT.top + 1 }).tile).toBeNull();
  });

  it('picks tiles over the whole map, not just the start region', () => {
    const game = fixture();
    const { width, height } = selectMap(game.world);
    game.showWholeMap();
    expect(game.pick(game.project(0.5, 0.5)).tile).toEqual({ x: 0, y: 0 });
    expect(game.pick(game.project(width - 0.5, height - 0.5)).tile).toEqual({ x: width - 1, y: height - 1 });
    expect(game.pick(game.project(width - 0.5, 0.5)).tile).toEqual({ x: width - 1, y: 0 });
  });

  it('writes nothing to the world', () => {
    const game = fixture();
    const before = serialize(game.world);
    game.pick(game.projectField(1.5, 10.5));
    game.pick(game.projectField(1.5, 1.5));
    expect(serialize(game.world)).toBe(before);
  });
});

describe('pickAt and the fog (#455)', () => {
  /** The start region's north-west tile; every other region starts locked, in the fog. */
  function startOrigin(game: Fixture): Point {
    const map = selectMap(game.world);
    const start = map.regions[map.start];
    if (start === undefined) throw new Error('no start region');
    return { x: start.x, y: start.y };
  }

  /** A gold deposit's entity at the centre of integer `tile`, as `setupGame` makes one. */
  function addDeposit(game: Fixture, tile: Point): Entity {
    const deposit = game.world.create();
    game.world.add(deposit, Position, { x: tile.x + 0.5, y: tile.y + 0.5 });
    game.world.add(deposit, Deposit, { resource: 'gold' });
    game.world.add(deposit, Renderable, { assetId: 'deposit.gold' });
    game.world.add(deposit, Selectable, {});
    game.draw();
    return deposit;
  }

  it('gives no entity, and the tile, for an enemy and a deposit in a locked region', () => {
    const game = fixture();
    game.showWholeMap();
    const start = startOrigin(game);
    const enemy = firstEnemy(game);
    const enemyTile = { x: start.x - 6, y: start.y + 4 };
    moveTo(game, enemy, { x: enemyTile.x + 0.5, y: enemyTile.y + 0.5 });
    const depositTile = { x: start.x - 9, y: start.y + 7 };
    const deposit = addDeposit(game, depositTile);

    for (const [entity, tile, elevation] of [
      [enemy, enemyTile, 0.3],
      [deposit, depositTile, 0.1],
    ] as const) {
      const centre = { x: tile.x + 0.5, y: tile.y + 0.5 };
      expect(inFog(game.world, centre)).toBe(true);
      // On the model: the mesh hit is dropped.
      const onModel = game.project(centre.x, centre.y, elevation);
      expect(game.rayHits(entity, onModel)).toBe(true);
      expect(game.pick(onModel).entity).toBeNull();
      // On the ground at its centre: the tile still picks, the tile fallback finds nothing.
      expect(game.pick(game.project(centre.x, centre.y))).toEqual({ entity: null, tile });
    }
  });

  it('still picks an enemy in the start region next to the border, and drops it once it stands across', () => {
    const game = fixture();
    game.showWholeMap();
    const start = startOrigin(game);
    const enemy = firstEnemy(game);
    const inside = { x: start.x + 0.5, y: start.y + 13.5 };
    moveTo(game, enemy, inside);
    expect(inFog(game.world, inside)).toBe(false);
    const insidePoint = game.project(inside.x, inside.y, 0.3);
    expect(game.rayHits(enemy, insidePoint)).toBe(true);
    expect(game.pick(insidePoint).entity).toBe(enemy);

    const across = { x: start.x - 0.5, y: start.y + 13.5 };
    moveTo(game, enemy, across);
    const acrossPoint = game.project(across.x, across.y, 0.3);
    expect(game.rayHits(enemy, acrossPoint)).toBe(true);
    expect(game.pick(acrossPoint).entity).toBeNull();
  });
});

describe('pickAt on a deposit', () => {
  function only(world: World, def: typeof Deposit | typeof Extractor): Entity {
    // Every region has a deposit; only the start region's is out of the fog in a new game.
    const [[entity] = [], ...more] = [...world.query(def, Position)].filter(([, , position]) => !inFog(world, position));
    if (entity === undefined || more.length > 0) throw new Error(`expected one ${def.name} out of the fog`);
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
    expect(game.pick(game.projectField(1.5, 10.5)).entity).toBe(game.tower);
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

describe('groundAt', () => {
  const SQUARE = { left: 10, top: 20, width: 600, height: 600 } as const;
  const center = { x: 30, y: 30 };
  // A square viewport at zoom 1 is as wide as the 16-tile core's diagonal plus the margin. Screen right runs along sim
  // (+1, -1) and screen up along (-1, -1); half a screen height covers `half / sin(pitch)` of ground.
  const half = 8 * (1 + CAMERA_MARGIN);
  const camera = (zoom: number): Camera => {
    const iso = createIsoCamera();
    iso.fit(16);
    iso.apply({ center, zoom }, SQUARE.width, SQUARE.height);
    return iso.camera;
  };
  const at = (zoom: number, clientX: number, clientY: number): Point => {
    const ground = groundAt(camera(zoom), SQUARE, { clientX, clientY });
    if (ground === null) throw new Error('no ground under the pixel');
    return ground;
  };

  it('returns the view centre under the centre pixel', () => {
    const ground = at(1, SQUARE.left + SQUARE.width / 2, SQUARE.top + SQUARE.height / 2);
    expect(ground.x).toBeCloseTo(center.x, 9);
    expect(ground.y).toBeCloseTo(center.y, 9);
  });

  it('returns the ground under a corner, unbounded by the map', () => {
    const up = half / Math.sin(CAMERA_PITCH);
    const ground = at(1, SQUARE.left, SQUARE.top);
    expect(ground.x).toBeCloseTo(center.x - half - up, 6);
    expect(ground.y).toBeCloseTo(center.y + half - up, 6);
    // Zoomed out, the top-right corner lies north of the map.
    expect(at(0.5, SQUARE.left + SQUARE.width, SQUARE.top).y).toBeLessThan(0);
  });

  it('brings a corner twice as close to the centre at zoom 2', () => {
    const corner = [SQUARE.left + SQUARE.width, SQUARE.top + SQUARE.height] as const;
    const wide = at(1, ...corner);
    const zoomed = at(2, ...corner);
    expect(zoomed.x - center.x).toBeCloseTo((wide.x - center.x) / 2, 9);
    expect(zoomed.y - center.y).toBeCloseTo((wide.y - center.y) / 2, 9);
  });

  it('inverts projectTo', () => {
    const cam = camera(1.5);
    const ground = groundAt(cam, SQUARE, { clientX: 123, clientY: 456 });
    if (ground === null) throw new Error('no ground under the pixel');
    const back = projectTo(cam, SQUARE, ground.x, ground.y);
    expect(back.clientX).toBeCloseTo(123, 6);
    expect(back.clientY).toBeCloseTo(456, 6);
  });
});

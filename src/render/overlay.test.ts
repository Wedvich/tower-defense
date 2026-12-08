import { Mesh, type Object3D, Scene } from 'three';
import { describe, expect, it } from 'vitest';
import {
  Facing,
  Position,
  PreviousFacing,
  Renderable,
  Selectable,
  Tower,
  createWorld,
  enqueueCommand,
  selectBuild,
  selectMap,
  selectPlacement,
  setupGame,
  step,
  type Entity,
  type Point,
  type World,
} from '../sim/index.ts';
import { createModel } from './models/index.ts';
import { OverlayView, type Overlay } from './overlay.ts';

const MAP = selectMap(createWorld({ seed: 1 }));
/** The start region's core, where the old 16×13 field sits since #285. */
const CORE = MAP.regions[MAP.start]?.core ?? { x: 0, y: 0, size: 0 };

/** Tile `(x, y)` of the old field, in world tiles. */
function fieldTile(x: number, y: number): Point {
  return { x: CORE.x + x, y: CORE.y + y };
}

/** The look `setLook` left on `object`, read back from what it changes: outline hulls and variant materials. */
function lookOf(object: Object3D): 'none' | 'hover' | 'selected' | 'ghost' | 'blocked' | 'upgrade' | 'other' {
  const meshes: Mesh[] = [];
  object.traverse((child) => {
    if (child instanceof Mesh) meshes.push(child);
  });
  if (meshes.some((mesh) => mesh.name === 'look.outline')) return 'selected';
  const names = meshes.flatMap((mesh) => (Array.isArray(mesh.material) ? mesh.material : [mesh.material]).map((m) => m.name));
  if (names.every((name) => !name.includes('#'))) return 'none';
  for (const look of ['hover', 'ghost', 'blocked', 'upgrade'] as const) {
    if (names.every((name) => name.endsWith(`#${look}`))) return look;
  }
  return 'other';
}

interface Fixture {
  readonly world: World;
  readonly scene: Scene;
  readonly view: OverlayView;
  readonly towers: readonly [Entity, Entity];
  readonly objectOf: (entity: Entity) => Object3D;
  readonly draw: (overlay?: Partial<Overlay>) => void;
  readonly select: (entity: Entity | null) => void;
}

/** A set-up game plus a second Selectable tower, with one model per tower like `EntitySync` keeps. */
function fixture(): Fixture {
  const world = createWorld({ seed: 1 });
  setupGame(world);
  const [first] = [...world.query(Tower)].map(([entity]) => entity);
  if (first === undefined) throw new Error('setupGame made no tower');
  const tower = world.get(first, Tower);
  if (tower === undefined) throw new Error('no Tower data');
  const second = world.create();
  world.add(second, Tower, { ...tower, range: 2.5 });
  // In the start region: anywhere else is in the fog, where `select` ignores it (#455).
  world.add(second, Position, { x: CORE.x + 2.5, y: CORE.y + 2.5 });
  world.add(second, Facing, { angle: 0 });
  world.add(second, PreviousFacing, { angle: 0 });
  world.add(second, Renderable, { assetId: 'tower.basic' });
  world.add(second, Selectable, {});

  const scene = new Scene();
  const view = new OverlayView(scene);
  const objects = new Map<Entity, Object3D>([
    [first, createModel('tower.basic')],
    [second, createModel('tower.basic')],
  ]);
  const objectOf = (entity: Entity): Object3D => {
    const object = objects.get(entity);
    if (object === undefined) throw new Error(`no object for ${entity}`);
    return object;
  };
  return {
    world,
    scene,
    view,
    towers: [first, second],
    objectOf,
    draw: (overlay = {}) => view.update(world, { hovered: null, ghost: null, placing: null, ...overlay }, (e) => objects.get(e)),
    select: (entity) => {
      enqueueCommand(world, { type: 'select', entity });
      step(world);
    },
  };
}

function meshCount(object: Object3D): number {
  let count = 0;
  object.traverse((child) => {
    if (child instanceof Mesh) count += 1;
  });
  return count;
}

function rangeCircles(scene: Scene): Object3D[] {
  return scene.children.filter((child) => child.name === 'indicator.range');
}

describe('OverlayView', () => {
  it('gives each tower the look for its hover and selection state', () => {
    const { towers, objectOf, draw, select } = fixture();
    const [a, b] = towers;
    const looks = (): string[] => towers.map((tower) => lookOf(objectOf(tower)));

    draw();
    expect(looks()).toEqual(['none', 'none']);

    draw({ hovered: a });
    expect(looks()).toEqual(['hover', 'none']);

    select(a);
    draw({ hovered: a });
    expect(looks()).toEqual(['selected', 'none']);

    draw({ hovered: b });
    expect(looks()).toEqual(['selected', 'hover']);

    draw();
    expect(looks()).toEqual(['selected', 'none']);

    select(null);
    draw();
    expect(looks()).toEqual(['none', 'none']);
  });

  it('draws one range circle at the selected tower, scaled to its range', () => {
    const { world, scene, towers, draw, select } = fixture();
    const [a, b] = towers;

    select(a);
    draw();
    const [circle] = rangeCircles(scene);
    if (circle === undefined) throw new Error('no range circle');
    expect(rangeCircles(scene)).toHaveLength(1);
    expect(world.get(a, Tower)?.range).toBe(4.5);
    expect(circle.scale.toArray()).toEqual([4.5, 1, 4.5]);
    expect([circle.position.x, circle.position.z]).toEqual([CORE.x + 1.5, CORE.y + 10.5]);

    select(b);
    draw();
    expect(rangeCircles(scene)).toEqual([circle]);
    expect(circle.scale.toArray()).toEqual([2.5, 1, 2.5]);
    expect([circle.position.x, circle.position.z]).toEqual([CORE.x + 2.5, CORE.y + 2.5]);
  });

  it('removes the range circle when nothing is selected, and draws none for a hover alone', () => {
    const { scene, towers, draw, select } = fixture();

    draw({ hovered: towers[0] });
    expect(rangeCircles(scene)).toHaveLength(0);

    select(towers[0]);
    draw();
    select(null);
    draw();
    expect(rangeCircles(scene)).toHaveLength(0);
  });

  it("draws a second ring with the upgrade look at a previewed upgrade's range, only for the selected tower", () => {
    const { scene, towers, draw, select } = fixture();
    const [a, b] = towers;
    select(a);

    draw({ rangePreview: { entity: a, range: 5.5 } });
    const circles = rangeCircles(scene);
    expect(circles.map((circle) => circle.scale.toArray())).toEqual([
      [4.5, 1, 4.5],
      [5.5, 1, 5.5],
    ]);
    expect(circles.map(lookOf)).toEqual(['none', 'upgrade']);
    // One draw call each: the look swaps materials, it adds no mesh.
    expect(circles.map(meshCount)).toEqual([1, 1]);
    expect(circles.map(groundOf)).toEqual(Array(2).fill([CORE.x + 1.5, CORE.y + 10.5]));
    const [current, preview] = circles;

    // Stale: names a tower that isn't selected.
    draw({ rangePreview: { entity: b, range: 5.5 } });
    expect(rangeCircles(scene)).toEqual([current]);

    draw({ rangePreview: null });
    expect(rangeCircles(scene)).toEqual([current]);
    expect(current?.scale.toArray()).toEqual([4.5, 1, 4.5]);

    // The same ring comes back, not a new one.
    draw({ rangePreview: { entity: a, range: 6 } });
    expect(rangeCircles(scene)).toEqual([current, preview]);
    expect(preview?.scale.toArray()).toEqual([6, 1, 6]);

    select(b);
    draw({ rangePreview: { entity: b, range: 3 } });
    expect(rangeCircles(scene).map(groundOf)).toEqual(Array(2).fill([CORE.x + 2.5, CORE.y + 2.5]));

    select(null);
    draw({ rangePreview: { entity: b, range: 3 } });
    expect(rangeCircles(scene)).toHaveLength(0);
  });

  it('removes the circle and the looks when the selected tower stops being Selectable', () => {
    const { world, scene, towers, objectOf, draw, select } = fixture();
    select(towers[0]);
    draw();

    world.remove(towers[0], Selectable);
    draw();

    expect(lookOf(objectOf(towers[0]))).toBe('none');
    expect(rangeCircles(scene)).toHaveLength(0);
  });

  it('resets every look and the circle on clear', () => {
    const { scene, towers, objectOf, draw, select, view } = fixture();
    select(towers[0]);
    draw({ hovered: towers[1], rangePreview: { entity: towers[0], range: 5.5 } });
    expect(rangeCircles(scene)).toHaveLength(2);

    view.clear();

    expect(towers.map((tower) => lookOf(objectOf(tower)))).toEqual(['none', 'none']);
    expect(rangeCircles(scene)).toHaveLength(0);
  });
});

/** Off the path and clear of both fixture towers. */
const FREE_TILE: Point = fieldTile(5, 5);
/** On the west lane, where it turns north in the start region. */
const PATH_TILE: Point = fieldTile(0, 11);

/** Scene children drawn for a tower-to-be: the ghost model and its tile outline and range circle. */
function ghostParts(scene: Scene): { tower: Object3D[]; tile: Object3D[]; range: Object3D[] } {
  const tower = scene.children.filter((child) => !child.name.startsWith('indicator.'));
  return { tower, tile: scene.children.filter((child) => child.name === 'indicator.tile'), range: rangeCircles(scene) };
}

function groundOf(object: Object3D): [number, number] {
  return [object.position.x, object.position.z];
}

describe('OverlayView placement', () => {
  it('draws the ghost tower, tile outline and range circle at the tile centre, ghost on a valid tile, blocked on an invalid one', () => {
    const { world, scene, draw } = fixture();
    expect(selectPlacement(world, FREE_TILE).ok).toBe(true);
    expect(selectPlacement(world, PATH_TILE).ok).toBe(false);
    const { range } = selectBuild(world);

    for (const [tile, valid, look] of [
      [FREE_TILE, true, 'ghost'],
      [PATH_TILE, false, 'blocked'],
    ] as const) {
      draw({ ghost: { tile, valid } });
      const parts = ghostParts(scene);
      const all = [...parts.tower, ...parts.tile, ...parts.range];
      expect(all).toHaveLength(3);
      expect(all.map(lookOf)).toEqual([look, look, look]);
      expect(all.map(groundOf)).toEqual(Array(3).fill([tile.x + 0.5, tile.y + 0.5]));
      expect(parts.range[0]?.scale.toArray()).toEqual([range, 1, range]);
    }
  });

  it('draws the build kind: the tower with its range circle, the gold mine over the deposit with none', () => {
    const { world, scene, draw } = fixture();
    const deposit: Point = fieldTile(3, 9);
    expect(selectPlacement(world, deposit, 'mine').ok).toBe(true);
    const tower = selectBuild(world, 'tower');
    expect(selectBuild(world, 'mine')).toMatchObject({ assetId: 'mine.gold', range: 0 });

    draw({ ghost: { tile: FREE_TILE, valid: true, kind: 'tower' } });
    let parts = ghostParts(scene);
    expect(parts.tower.map((object) => object.name)).toEqual([tower.assetId]);
    expect(parts.tile).toHaveLength(1);
    expect(parts.range.map((circle) => circle.scale.toArray())).toEqual([[tower.range, 1, tower.range]]);

    draw({ ghost: { tile: deposit, valid: true, kind: 'mine' } });
    parts = ghostParts(scene);
    expect(parts.tower.map((object) => object.name)).toEqual(['mine.gold']);
    expect([...parts.tower, ...parts.tile].map(lookOf)).toEqual(['ghost', 'ghost']);
    expect([...parts.tower, ...parts.tile].map(groundOf)).toEqual(Array(2).fill([deposit.x + 0.5, deposit.y + 0.5]));
    expect(parts.range).toHaveLength(0);

    draw({ ghost: { tile: FREE_TILE, valid: false, kind: 'tower' } });
    parts = ghostParts(scene);
    expect(parts.tower.map((object) => object.name)).toEqual([tower.assetId]);
    expect(parts.range.map(lookOf)).toEqual(['blocked']);
  });

  it("draws a tower ghost from its type's build view, basic when absent, rebuilding only when the type changes", () => {
    const { world, scene, draw } = fixture();
    const acid = selectBuild(world, 'tower', 'acid');
    const basic = selectBuild(world, 'tower', 'basic');
    expect([acid.assetId, basic.assetId]).toEqual(['tower.acid', 'tower.basic']);
    const drawn = (): { object: Object3D | undefined; ring: number[] | undefined } => {
      const parts = ghostParts(scene);
      expect(parts.tower).toHaveLength(1);
      return { object: parts.tower[0], ring: parts.range[0]?.scale.toArray() };
    };

    draw({ ghost: { tile: FREE_TILE, valid: true, kind: 'tower' } });
    const first = drawn();
    expect(first.object?.name).toBe('tower.basic');
    expect(first.ring).toEqual([basic.range, 1, basic.range]);

    draw({ ghost: { tile: FREE_TILE, valid: true, kind: 'tower', tower: 'acid' } });
    const acidGhost = drawn();
    expect(acidGhost.object?.name).toBe('tower.acid');
    expect(acidGhost.ring).toEqual([acid.range, 1, acid.range]);
    draw({ ghost: { tile: PATH_TILE, valid: false, kind: 'tower', tower: 'acid' } });
    expect(drawn().object).toBe(acidGhost.object);

    draw({ ghost: { tile: FREE_TILE, valid: true, kind: 'tower', tower: 'basic' } });
    const basicGhost = drawn();
    expect(basicGhost.object?.name).toBe('tower.basic');
    expect(basicGhost.object).not.toBe(acidGhost.object);
    draw({ ghost: { tile: FREE_TILE, valid: true, kind: 'tower' } });
    expect(drawn().object).toBe(basicGhost.object);

    draw({ ghost: { tile: FREE_TILE, valid: true, kind: 'tower', tower: 'acid' } });
    const again = drawn().object;
    expect(again?.name).toBe('tower.acid');
    expect(again).not.toBe(basicGhost.object);
  });

  it('draws nothing for a ghost off the map, and removes the ghost once placing ends', () => {
    const { scene, draw } = fixture();
    draw();
    expect(scene.children).toHaveLength(0);

    draw({ ghost: { tile: FREE_TILE, valid: true } });
    expect(scene.children).toHaveLength(3);
    draw({ ghost: null });
    expect(scene.children).toHaveLength(0);
  });

  it('shows no hover or selection look and no selection circle while placing', () => {
    const { scene, towers, objectOf, draw, select } = fixture();
    select(towers[0]);

    draw({ hovered: towers[1], ghost: { tile: FREE_TILE, valid: true } });

    expect(towers.map((tower) => lookOf(objectOf(tower)))).toEqual(['none', 'none']);
    expect(rangeCircles(scene)).toHaveLength(1);
    expect(groundOf(rangeCircles(scene)[0] ?? scene)).toEqual([FREE_TILE.x + 0.5, FREE_TILE.y + 0.5]);
  });

  it("gives a pending tower the ghost look and footprint, and drops them once its landing starts", () => {
    const world = createWorld({ seed: 1 });
    setupGame(world);
    enqueueCommand(world, { type: 'togglePause' });
    step(world);
    enqueueCommand(world, { type: 'placeTower', x: FREE_TILE.x, y: FREE_TILE.y });
    step(world);
    const pending = selectBuild(world).pending;
    if (pending === null) throw new Error('no pending tower');

    const scene = new Scene();
    const view = new OverlayView(scene);
    const model = createModel('tower.basic');
    const draw = (): void => view.update(world, { hovered: null, ghost: null, placing: null }, (e) => (e === pending.entity ? model : undefined));

    draw();
    expect(lookOf(model)).toBe('ghost');
    const parts = ghostParts(scene);
    expect([...parts.tile, ...parts.range].map(lookOf)).toEqual(['ghost', 'ghost']);
    expect([...parts.tile, ...parts.range].map(groundOf)).toEqual(Array(2).fill([FREE_TILE.x + 0.5, FREE_TILE.y + 0.5]));
    expect(parts.range[0]?.scale.toArray()).toEqual([selectBuild(world).range, 1, selectBuild(world).range]);

    enqueueCommand(world, { type: 'togglePause' });
    step(world);
    step(world);
    expect(selectBuild(world).pending).toBeNull();
    draw();
    expect(lookOf(model)).toBe('none');
    expect(scene.children).toHaveLength(0);
  });
});

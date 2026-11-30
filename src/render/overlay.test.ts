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
  setupGame,
  step,
  type Entity,
  type World,
} from '../sim/index.ts';
import { createModel } from './models/index.ts';
import { OverlayView, type Overlay } from './overlay.ts';

/** The look `setLook` left on `object`, read back from what it changes: outline hulls and variant materials. */
function lookOf(object: Object3D): 'none' | 'hover' | 'selected' | 'other' {
  const meshes: Mesh[] = [];
  object.traverse((child) => {
    if (child instanceof Mesh) meshes.push(child);
  });
  if (meshes.some((mesh) => mesh.name === 'look.outline')) return 'selected';
  const names = meshes.flatMap((mesh) => (Array.isArray(mesh.material) ? mesh.material : [mesh.material]).map((m) => m.name));
  if (names.every((name) => !name.includes('#'))) return 'none';
  return names.every((name) => name.endsWith('#hover')) ? 'hover' : 'other';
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
  world.add(second, Position, { x: 2.5, y: 2.5 });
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
    draw: (overlay = {}) => view.update(world, { hovered: null, ghost: null, ...overlay }, (e) => objects.get(e)),
    select: (entity) => {
      enqueueCommand(world, { type: 'select', entity });
      step(world);
    },
  };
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
    expect([circle.position.x, circle.position.z]).toEqual([6.5, 6.5]);

    select(b);
    draw();
    expect(rangeCircles(scene)).toEqual([circle]);
    expect(circle.scale.toArray()).toEqual([2.5, 1, 2.5]);
    expect([circle.position.x, circle.position.z]).toEqual([2.5, 2.5]);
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
    draw({ hovered: towers[1] });

    view.clear();

    expect(towers.map((tower) => lookOf(objectOf(tower)))).toEqual(['none', 'none']);
    expect(rangeCircles(scene)).toHaveLength(0);
  });
});

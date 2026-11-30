import { Group, Vector3 } from 'three';
import { describe, expect, it, vi } from 'vitest';
import { Facing, Position, PreviousFacing, PreviousPosition, Renderable, createWorld } from '../sim/index.ts';
import { EntitySync } from './sync.ts';

describe('EntitySync facing', () => {
  it('turns a model facing +x to the sim heading (π/2 faces sim +y, scene +z)', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const world = createWorld({ seed: 1 });
    const entity = world.create();
    world.add(entity, Position, { x: 1, y: 1 });
    world.add(entity, Facing, { angle: Math.PI / 2 });
    world.add(entity, Renderable, { assetId: 'test.sync' });

    const sync = new EntitySync(new Group());
    sync.update(world, 1);

    const object = sync.objectFor(entity);
    if (object === undefined) throw new Error('no object for entity');
    const forward = new Vector3(1, 0, 0).applyEuler(object.rotation);
    expect(forward.x).toBeCloseTo(0, 9);
    expect(forward.z).toBeCloseTo(1, 9);
  });

  it('interpolates from PreviousFacing to Facing the short way across ±180°', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const world = createWorld({ seed: 1 });
    const entity = world.create();
    world.add(entity, Position, { x: 1, y: 1 });
    world.add(entity, PreviousFacing, { angle: (170 * Math.PI) / 180 });
    world.add(entity, Facing, { angle: (-170 * Math.PI) / 180 });
    world.add(entity, Renderable, { assetId: 'test.sync' });

    const sync = new EntitySync(new Group());
    sync.update(world, 0.5);

    const object = sync.objectFor(entity);
    if (object === undefined) throw new Error('no object for entity');
    // Halfway through a 20° turn across the wrap faces sim -x (scene -x), not +x the long way round.
    const forward = new Vector3(1, 0, 0).applyEuler(object.rotation);
    expect(forward.x).toBeCloseTo(-1, 9);
    expect(forward.z).toBeCloseTo(0, 9);
  });
});

describe('EntitySync', () => {
  it('creates, interpolates and removes objects for renderable entities', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {}); // placeholder warning for the unregistered test asset
    const world = createWorld({ seed: 1 });
    const moving = world.create();
    world.add(moving, Position, { x: 4, y: 2 });
    world.add(moving, PreviousPosition, { x: 2, y: 2 });
    world.add(moving, Renderable, { assetId: 'test.sync' });
    const still = world.create();
    world.add(still, Position, { x: 1, y: 3 });
    world.add(still, Renderable, { assetId: 'test.sync' });
    const invisible = world.create();
    world.add(invisible, Position, { x: 0, y: 0 });

    const scene = new Group();
    const sync = new EntitySync(scene);
    sync.update(world, 0.25);

    expect(scene.children).toHaveLength(2);
    // Sim (x, y) maps to scene (x, 0, y); alpha 0.25 is a quarter of the way from previous to current.
    expect(sync.objectFor(moving)?.position.toArray()).toEqual([2.5, 0, 2]);
    // Without PreviousPosition the object sits at Position.
    expect(sync.objectFor(still)?.position.toArray()).toEqual([1, 0, 3]);

    const object = sync.objectFor(moving);
    sync.update(world, 1);
    expect(sync.objectFor(moving)).toBe(object);
    expect(object?.position.toArray()).toEqual([4, 0, 2]);

    world.destroy(moving);
    sync.update(world, 1);
    expect(sync.size).toBe(1);
    expect(scene.children).toHaveLength(1);
    expect(sync.objectFor(moving)).toBeUndefined();
  });
});

import { Box3, Group, type Object3D, Vector3 } from 'three';
import { describe, expect, it, vi } from 'vitest';
import {
  Facing,
  Position,
  PreviousFacing,
  PreviousPosition,
  Projectile,
  Renderable,
  createWorld,
  type Entity,
  type World,
} from '../sim/index.ts';
import { boltHeight, boltPitch } from './arc.ts';
import { HIT_HEIGHT } from './effects/hit.ts';
import { MUZZLE_HEIGHT } from './models/tower.ts';
import { EntitySync } from './sync.ts';

describe('EntitySync projectile arc', () => {
  const DISTANCE = 4;

  // A bolt launched from (0, 0) at a target standing at (DISTANCE, 0).
  function launch(): { world: World; bolt: Entity; target: Entity; sync: EntitySync } {
    const world = createWorld({ seed: 1 });
    const target = world.create();
    world.add(target, Position, { x: DISTANCE, y: 0 });
    const bolt = world.create();
    world.add(bolt, Position, { x: 0, y: 0 });
    world.add(bolt, PreviousPosition, { x: 0, y: 0 });
    world.add(bolt, Facing, { angle: 0 });
    world.add(bolt, Projectile, { target, damage: 1, tilesPerSecond: 8, lastX: DISTANCE, lastY: 0 });
    world.add(bolt, Renderable, { assetId: 'projectile.bolt' });
    const sync = new EntitySync(new Group());
    sync.update(world, 0);
    return { world, bolt, target, sync };
  }

  function moveTo(world: World, entity: Entity, from: number, to: number): void {
    world.add(entity, PreviousPosition, { x: from, y: 0 });
    world.add(entity, Position, { x: to, y: 0 });
  }

  function objectOf(sync: EntitySync, entity: Entity): Object3D {
    const object = sync.objectFor(entity);
    if (object === undefined) throw new Error('no object for entity');
    return object;
  }

  it('leaves the muzzle at MUZZLE_HEIGHT, nose up, pitching about the bolt centre', () => {
    const { bolt, sync } = launch();
    const object = objectOf(sync, bolt);
    expect(object.position.y).toBeCloseTo(MUZZLE_HEIGHT, 9);
    expect(object.rotation.z).toBeCloseTo(boltPitch(0, DISTANCE), 9);
    expect(object.rotation.z).toBeGreaterThan(0);

    // The bolt geometry has MUZZLE_HEIGHT built in; the pivot cancels it so the bolt pitches in place.
    object.updateMatrixWorld(true);
    const centre = new Box3().setFromObject(object).getCenter(new Vector3());
    expect(centre.y).toBeCloseTo(object.position.y, 6);
  });

  it('takes height and pitch from the alpha-interpolated position, not the tick Position', () => {
    const { world, bolt, sync } = launch();
    moveTo(world, bolt, 1, 3);

    sync.update(world, 0.25);
    const object = objectOf(sync, bolt);
    expect(object.position.x).toBeCloseTo(1.5, 9);
    expect(object.position.y).toBeCloseTo(boltHeight(1.5 / DISTANCE, DISTANCE), 9);
    expect(object.rotation.z).toBeCloseTo(boltPitch(1.5 / DISTANCE, DISTANCE), 9);

    sync.update(world, 0.75);
    expect(object.position.y).toBeCloseTo(boltHeight(2.5 / DISTANCE, DISTANCE), 9);
    expect(object.rotation.z).toBeLessThan(0);
  });

  it('aims at the interpolated target, then at lastX/lastY once the target is gone, landing at HIT_HEIGHT', () => {
    const { world, bolt, target, sync } = launch();
    moveTo(world, bolt, 1, 2);
    moveTo(world, target, DISTANCE, DISTANCE + 2);

    sync.update(world, 0.5);
    const object = objectOf(sync, bolt);
    // Bolt drawn at 1.5, target drawn at 5: 1.5 of 5 tiles flown.
    expect(object.position.y).toBeCloseTo(boltHeight(1.5 / 5, 5), 9);

    world.destroy(target);
    moveTo(world, bolt, 2, 3);
    world.add(bolt, Projectile, { target, damage: 1, tilesPerSecond: 8, lastX: 6, lastY: 0 });
    sync.update(world, 1);
    expect(object.position.y).toBeCloseTo(boltHeight(3 / 6, 6), 9);

    moveTo(world, bolt, 6, 6);
    sync.update(world, 1);
    expect(object.position.y).toBeCloseTo(HIT_HEIGHT, 9);
  });

  it('forgets a bolt once its entity is gone', () => {
    const { world, bolt, sync } = launch();
    world.destroy(bolt);
    sync.update(world, 1);
    expect(sync.size).toBe(0);
  });
});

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

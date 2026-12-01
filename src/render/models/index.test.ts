import { Box3, Mesh, MeshStandardMaterial, Vector3, type Object3D } from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createModel } from './index.ts';
import { MUZZLE_HEIGHT } from '../../sim/index.ts';

describe('createModel', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders unknown asset ids as a magenta cube and warns once per id', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const first = createModel('test.unknown');
    createModel('test.unknown');
    createModel('test.other');

    expect(first).toBeInstanceOf(Mesh);
    const material = first instanceof Mesh ? first.material : undefined;
    expect(material).toBeInstanceOf(MeshStandardMaterial);
    expect(material instanceof MeshStandardMaterial && material.color.getHex()).toBe(0xff00ff);
    expect(warn).toHaveBeenCalledTimes(2);
    expect(warn.mock.calls.map(([message]) => message)).toEqual([
      expect.stringContaining('test.unknown'),
      expect.stringContaining('test.other'),
    ]);
  });
});

describe('registered models', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  function meshes(model: Object3D): Mesh[] {
    const found: Mesh[] = [];
    model.traverse((child) => {
      if (child instanceof Mesh) found.push(child);
    });
    return found;
  }

  function isPlaceholder(model: Object3D): boolean {
    return meshes(model).some((mesh) => mesh.material instanceof MeshStandardMaterial && mesh.material.color.getHex() === 0xff00ff);
  }

  it('builds enemy.grunt as a 0.5–0.7 tile wide, shadow-casting model standing on the origin', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const grunt = createModel('enemy.grunt');
    const box = new Box3().setFromObject(grunt);
    const size = box.getSize(new Vector3());
    const centre = box.getCenter(new Vector3());

    expect(warn).not.toHaveBeenCalled();
    expect(isPlaceholder(grunt)).toBe(false);
    expect(box.min.y).toBeCloseTo(0, 5);
    expect(size.x).toBeGreaterThanOrEqual(0.5);
    expect(size.x).toBeLessThanOrEqual(0.7);
    expect(size.z).toBeGreaterThanOrEqual(0.5);
    expect(size.z).toBeLessThanOrEqual(0.7);
    expect(Math.abs(centre.x)).toBeLessThan(0.1);
    expect(centre.z).toBeCloseTo(0, 5);
    expect(meshes(grunt).every((mesh) => mesh.castShadow)).toBe(true);
  });

  it('has a front: enemy.grunt extends further toward +x than -x', () => {
    const box = new Box3().setFromObject(createModel('enemy.grunt'));
    expect(box.max.x).toBeGreaterThan(-box.min.x);
  });

  it('builds terrain.path as a flat 1×1 tile just above the ground that receives shadows', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const tile = createModel('terrain.path');
    const box = new Box3().setFromObject(tile);

    expect(warn).not.toHaveBeenCalled();
    expect(isPlaceholder(tile)).toBe(false);
    expect(box.min.x).toBeCloseTo(-0.5, 5);
    expect(box.max.x).toBeCloseTo(0.5, 5);
    expect(box.min.z).toBeCloseTo(-0.5, 5);
    expect(box.max.z).toBeCloseTo(0.5, 5);
    expect(box.min.y).toBeGreaterThan(0);
    expect(box.max.y).toBeLessThanOrEqual(0.02);
    expect(meshes(tile).every((mesh) => mesh.receiveShadow)).toBe(true);
  });

  it('builds tower.basic within a 1×1 footprint, 1–1.5 tiles tall, standing on the origin and casting shadows', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const tower = createModel('tower.basic');
    const box = new Box3().setFromObject(tower);
    const size = box.getSize(new Vector3());

    expect(warn).not.toHaveBeenCalled();
    expect(isPlaceholder(tower)).toBe(false);
    expect(box.min.y).toBeCloseTo(0, 5);
    expect(size.y).toBeGreaterThanOrEqual(1);
    expect(size.y).toBeLessThanOrEqual(1.5);
    for (const extent of [box.min.x, box.max.x, box.min.z, box.max.z]) {
      expect(Math.abs(extent)).toBeLessThanOrEqual(0.5);
    }
    expect(meshes(tower).every((mesh) => mesh.castShadow)).toBe(true);
  });

  it('has a front: tower.basic points +x, and turning its head turns the front', () => {
    const tower = createModel('tower.basic');
    const head = tower.getObjectByName('head');
    if (head === undefined) throw new Error('tower.basic has no head');

    const facing = new Box3().setFromObject(head);
    expect(facing.max.x).toBeGreaterThan(-facing.min.x + 0.1);

    head.rotation.set(0, Math.PI, 0);
    tower.updateMatrixWorld(true);
    const turned = new Box3().setFromObject(head);
    expect(-turned.min.x).toBeGreaterThan(turned.max.x + 0.1);
  });

  it('builds projectile.bolt as a small dart along +x at the tower muzzle height', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const bolt = createModel('projectile.bolt');
    const box = new Box3().setFromObject(bolt);
    const size = box.getSize(new Vector3());
    const centre = box.getCenter(new Vector3());

    expect(warn).not.toHaveBeenCalled();
    expect(isPlaceholder(bolt)).toBe(false);
    expect(size.x).toBeLessThan(0.3);
    expect(size.x).toBeGreaterThan(2 * size.y);
    expect(size.x).toBeGreaterThan(2 * size.z);
    expect(centre.x).toBeCloseTo(0, 5);
    expect(centre.z).toBeCloseTo(0, 5);
    expect(centre.y).toBeCloseTo(MUZZLE_HEIGHT, 5);
  });

  it('fires from the barrel: the muzzle height lies inside the tower head', () => {
    const tower = createModel('tower.basic');
    const head = tower.getObjectByName('head');
    if (head === undefined) throw new Error('tower.basic has no head');
    const headBox = new Box3().setFromObject(head);
    expect(MUZZLE_HEIGHT).toBeGreaterThan(headBox.min.y);
    expect(MUZZLE_HEIGHT).toBeLessThan(headBox.max.y);
  });

  it('shares geometry and materials between instances', () => {
    for (const id of ['enemy.grunt', 'terrain.path', 'tower.basic', 'projectile.bolt']) {
      const [a, b] = [meshes(createModel(id)), meshes(createModel(id))];
      expect(a).toHaveLength(b.length);
      for (let i = 0; i < a.length; i++) {
        expect(a[i]?.geometry).toBe(b[i]?.geometry);
        expect(a[i]?.material).toBe(b[i]?.material);
      }
    }
  });

  // One draw call per mesh (twice for shadow casters), so a part added unmerged fails here.
  it.each([
    ['enemy.grunt', 1],
    ['enemy.brute', 1],
    ['tower.basic', 3],
    ['indicator.healthbar', 2],
  ] as const)('builds %s from %d mesh(es)', (id, count) => {
    expect(meshes(createModel(id))).toHaveLength(count);
  });
});

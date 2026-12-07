import { Box3, Mesh, MeshBasicMaterial, MeshStandardMaterial, Vector3, type Material, type Object3D } from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createModel, isInstanced, setLook } from './index.ts';
import { FinishPartsMaterial } from './merge.ts';
import { PALETTE } from './palette.ts';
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

describe('isInstanced', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each([
    ['enemy.grunt', true],
    ['enemy.brute', true],
    ['indicator.healthbar', true],
    ['test.unknown', false],
  ])('is %s → %s, and never warns', (assetId, expected) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(isInstanced(assetId)).toBe(expected);
    expect(warn).not.toHaveBeenCalled();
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

  it.each([
    ['tower.basic', 1, 1.5],
    ['tower.basic.2', 1.5, 1.9],
    ['tower.acid', 1.2, 1.4],
    ['tower.acid.2', 1.6, 1.9],
  ] as const)('builds %s within a 1×1 footprint, %d–%d tiles tall, standing on the origin and casting shadows', (id, min, max) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const tower = createModel(id);
    const box = new Box3().setFromObject(tower);
    const size = box.getSize(new Vector3());

    expect(warn).not.toHaveBeenCalled();
    expect(isPlaceholder(tower)).toBe(false);
    expect(box.min.y).toBeCloseTo(0, 5);
    expect(size.y).toBeGreaterThanOrEqual(min);
    expect(size.y).toBeLessThanOrEqual(max);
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

  it('builds projectile.acid as a droplet along +x at the muzzle height: round end first, chunkier than the bolt', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const droplet = createModel('projectile.acid');
    const box = new Box3().setFromObject(droplet);
    const size = box.getSize(new Vector3());
    const centre = box.getCenter(new Vector3());
    const bolt = new Box3().setFromObject(createModel('projectile.bolt')).getSize(new Vector3());

    expect(warn).not.toHaveBeenCalled();
    expect(isPlaceholder(droplet)).toBe(false);
    expect(size.x).toBeLessThan(bolt.x);
    expect(size.x).toBeGreaterThan(1.3 * size.y);
    expect(size.y).toBeGreaterThan(1.3 * bolt.y);
    // Round across the flight line: a six-sided lathe, so its two widths differ by the hexagon's corners.
    expect(size.z / size.y).toBeGreaterThan(0.8);
    expect(size.z / size.y).toBeLessThan(1.25);
    expect(centre.x).toBeCloseTo(0, 5);
    expect(centre.z).toBeCloseTo(0, 5);
    expect(centre.y).toBeCloseTo(MUZZLE_HEIGHT, 5);
    expect(meshes(droplet).every((mesh) => !mesh.castShadow)).toBe(true);

    // Thickest ahead of the centre: the leading half holds the wide end, the trailing half the point.
    if (!(droplet instanceof Mesh)) throw new Error('projectile.acid is not a single mesh');
    const position = droplet.geometry.getAttribute('position');
    let widestX = 0;
    let widest = 0;
    for (let i = 0; i < position.count; i++) {
      const radius = Math.hypot(position.getY(i) - MUZZLE_HEIGHT, position.getZ(i));
      if (radius > widest) [widest, widestX] = [radius, position.getX(i)];
    }
    expect(widestX).toBeGreaterThan(0);
  });

  it("colours projectile.acid with tower.acid's glow and projectile.bolt with tower.basic's energy, so each shot matches its tower", () => {
    const colourOf = (id: string): number => {
      const model = createModel(id);
      if (!(model instanceof Mesh) || !(model.material instanceof MeshBasicMaterial)) throw new Error(`${id}: not unlit`);
      return model.material.color.getHex();
    };
    expect(colourOf('projectile.acid')).toBe(PALETTE.acidGlow);
    expect(colourOf('projectile.bolt')).toBe(PALETTE.energy);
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
    for (const id of [
      'enemy.grunt',
      'tower.basic',
      'tower.basic.2',
      'tower.acid',
      'tower.acid.2',
      'projectile.bolt',
      'projectile.acid',
      'deposit.gold',
      'mine.gold',
    ]) {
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
    ['tower.basic.2', 3],
    ['tower.acid', 3],
    ['tower.acid.2', 3],
    ['indicator.healthbar', 2],
    ['deposit.gold', 1],
    ['mine.gold', 1],
    ['projectile.acid', 1],
  ] as const)('builds %s from %d mesh(es)', (id, count) => {
    expect(meshes(createModel(id))).toHaveLength(count);
  });
});

/** Static single-mesh models: the resource deposit and the building on it (#253). */
describe.each(['deposit.gold', 'mine.gold'])('%s', (id) => {
  const TRIANGLE_BUDGET = 600;

  function model(): Mesh {
    const object = createModel(id);
    if (!(object instanceof Mesh)) throw new Error(`${id} is not a single mesh`);
    return object;
  }

  function materialsOf(mesh: Mesh): Material[] {
    return Array.isArray(mesh.material) ? mesh.material : [mesh.material];
  }

  function triangles(mesh: Mesh): number {
    return (mesh.geometry.index?.count ?? mesh.geometry.getAttribute('position').count) / 3;
  }

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('is registered as one merged, shadow-casting mesh within the triangle budget', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const mesh = model();

    expect(warn).not.toHaveBeenCalled();
    expect(mesh.material).toBeInstanceOf(FinishPartsMaterial);
    expect(mesh.geometry.hasAttribute('color')).toBe(true);
    expect(mesh.castShadow).toBe(true);
    expect(mesh.receiveShadow).toBe(true);
    expect(triangles(mesh)).toBeLessThanOrEqual(TRIANGLE_BUDGET);
  });

  it('fits one tile, centred on the origin', () => {
    const box = new Box3().setFromObject(model());
    for (const extent of [box.min.x, box.max.x, box.min.z, box.max.z]) {
      expect(Math.abs(extent)).toBeLessThanOrEqual(0.5);
    }
    const centre = box.getCenter(new Vector3());
    expect(Math.abs(centre.x)).toBeLessThan(0.1);
    expect(Math.abs(centre.z)).toBeLessThan(0.1);
  });

  it('takes every look and comes back from it unchanged', () => {
    const mesh = model();
    const original = mesh.material;

    for (const look of ['ghost', 'blocked'] as const) {
      setLook(mesh, look);
      expect(mesh.castShadow).toBe(false);
      expect(materialsOf(mesh).every((material) => material.transparent)).toBe(true);
    }
    setLook(mesh, 'selected');
    expect(mesh.children.length).toBeGreaterThan(0);
    setLook(mesh, 'none');

    expect(mesh.material).toBe(original);
    expect(mesh.castShadow).toBe(true);
    expect(mesh.children).toHaveLength(0);
  });
});

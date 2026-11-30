import { Box3, Mesh, MeshBasicMaterial, Triangle, Vector3, type Object3D } from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createModel } from './index.ts';

const IDS = ['indicator.range', 'indicator.tile'] as const;

function meshes(model: Object3D): Mesh[] {
  const found: Mesh[] = [];
  model.traverse((child) => {
    if (child instanceof Mesh) found.push(child);
  });
  return found;
}

function sizeOf(model: Object3D): Vector3 {
  return new Box3().setFromObject(model).getSize(new Vector3());
}

/** Alpha of the vertex furthest from the centre and of the one nearest it. */
function edgeAndCentreAlpha(mesh: Mesh): { edge: number; centre: number } {
  const position = mesh.geometry.getAttribute('position');
  const color = mesh.geometry.getAttribute('color');
  let edge = { distance: -Infinity, alpha: 0 };
  let centre = { distance: Infinity, alpha: 0 };
  for (let i = 0; i < position.count; i++) {
    const distance = Math.max(Math.abs(position.getX(i)), Math.abs(position.getZ(i)));
    if (distance > edge.distance) edge = { distance, alpha: color.getW(i) };
    if (distance < centre.distance) centre = { distance, alpha: color.getW(i) };
  }
  return { edge: edge.alpha, centre: centre.alpha };
}

describe.each(IDS)('%s', (id) => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('is registered and built from ordinary meshes and materials that setLook can tint', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const model = createModel(id);
    expect(warn).not.toHaveBeenCalled();
    expect(meshes(model)).not.toHaveLength(0);
    for (const mesh of meshes(model)) expect(mesh.material).toBeInstanceOf(MeshBasicMaterial);
  });

  it('lies flat on the ground, just above path tiles, centred on its origin', () => {
    const box = new Box3().setFromObject(createModel(id));
    const centre = box.getCenter(new Vector3());
    expect(box.max.y - box.min.y).toBeLessThan(1e-6);
    expect(box.min.y).toBeGreaterThan(0.01);
    expect(box.min.y).toBeLessThan(0.05);
    expect(centre.x).toBeCloseTo(0, 6);
    expect(centre.z).toBeCloseTo(0, 6);
  });

  it('faces up, so the camera sees its front faces', () => {
    for (const mesh of meshes(createModel(id))) {
      const position = mesh.geometry.getAttribute('position');
      const index = mesh.geometry.getIndex();
      if (index === null) throw new Error('expected indexed geometry');
      const [a, b, c] = [new Vector3(), new Vector3(), new Vector3()];
      const normal = new Vector3();
      for (let i = 0; i < index.count; i += 3) {
        a.fromBufferAttribute(position, index.getX(i));
        b.fromBufferAttribute(position, index.getX(i + 1));
        c.fromBufferAttribute(position, index.getX(i + 2));
        if (new Triangle(a, b, c).getArea() < 1e-9) continue;
        expect(new Triangle(a, b, c).getNormal(normal).y).toBeCloseTo(1, 6);
      }
    }
  });

  it('draws under units and health bars: translucent, no depth writes, no shadows, drawn first', () => {
    for (const mesh of meshes(createModel(id))) {
      const material = mesh.material;
      if (!(material instanceof MeshBasicMaterial)) throw new Error('expected MeshBasicMaterial');
      expect(material.depthWrite).toBe(false);
      expect(material.transparent).toBe(true);
      expect(mesh.castShadow).toBe(false);
      expect(mesh.renderOrder).toBeLessThan(0);
    }
  });

  it('has a soft fill and a clear edge', () => {
    for (const mesh of meshes(createModel(id))) {
      const { edge, centre } = edgeAndCentreAlpha(mesh);
      expect(centre).toBeGreaterThan(0);
      expect(centre).toBeLessThan(0.2);
      expect(edge).toBeGreaterThan(0.75);
    }
  });

  it('shares geometry and material between instances', () => {
    const [a, b] = [meshes(createModel(id)), meshes(createModel(id))];
    a.forEach((mesh, i) => {
      expect(mesh.geometry).toBe(b[i]?.geometry);
      expect(mesh.material).toBe(b[i]?.material);
    });
  });
});

describe('indicator.range', () => {
  it('is a circle of radius 1', () => {
    const range = createModel('indicator.range');
    const size = sizeOf(range);
    expect(size.x).toBeCloseTo(2, 6);
    expect(size.z).toBeCloseTo(2, 6);
    for (const mesh of meshes(range)) {
      const position = mesh.geometry.getAttribute('position');
      let furthest = 0;
      for (let i = 0; i < position.count; i++) furthest = Math.max(furthest, Math.hypot(position.getX(i), position.getZ(i)));
      expect(furthest).toBeCloseTo(1, 6);
    }
  });
});

describe('indicator.tile', () => {
  it('is a 1×1 outline', () => {
    const size = sizeOf(createModel('indicator.tile'));
    expect(size.x).toBeCloseTo(1, 6);
    expect(size.z).toBeCloseTo(1, 6);
  });
});

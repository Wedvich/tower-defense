import { Box3, Mesh, MeshBasicMaterial, ShaderLib, Triangle, Vector3, type Object3D } from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HEALTH_BAR_FRAME } from './healthbar.ts';
import { createModel } from './index.ts';
import { RANGE_STROKE, insetStrokeShader, rangeVertexRadius } from './indicators.ts';
import { setLook } from './looks.ts';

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

/** 1 where the range shader pulls a vertex in by the stroke width, else 0. */
function insetOf(mesh: Mesh, i: number): number {
  return mesh.geometry.hasAttribute('strokeInset') ? mesh.geometry.getAttribute('strokeInset').getX(i) : 0;
}

/** Alpha of the vertex furthest from the centre and of the one nearest it, after the range shader's inset. */
function edgeAndCentreAlpha(mesh: Mesh): { edge: number; centre: number } {
  const position = mesh.geometry.getAttribute('position');
  const color = mesh.geometry.getAttribute('color');
  let edge = { distance: -Infinity, alpha: 0 };
  let centre = { distance: Infinity, alpha: 0 };
  for (let i = 0; i < position.count; i++) {
    const distance = Math.max(Math.abs(position.getX(i)), Math.abs(position.getZ(i))) * (1 - insetOf(mesh, i) * RANGE_STROKE);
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

  /** Rings of the range circle as drawn at `range`: radius in tiles after the shader's inset, alpha and shade. */
  function ringsAt(range: number): { radius: number; alpha: number; shade: number }[] {
    const mesh = meshes(createModel('indicator.range'))[0];
    if (mesh === undefined) throw new Error('expected a mesh');
    const position = mesh.geometry.getAttribute('position');
    const color = mesh.geometry.getAttribute('color');
    const rings = new Map<string, { radius: number; alpha: number; shade: number }>();
    for (let i = 0; i < position.count; i++) {
      const ring = {
        radius: rangeVertexRadius(Math.hypot(position.getX(i), position.getZ(i)), insetOf(mesh, i) === 1, range),
        alpha: color.getW(i),
        shade: color.getX(i),
      };
      rings.set(`${ring.radius.toFixed(6)}|${ring.alpha}`, ring);
    }
    return [...rings.values()].sort((a, b) => a.radius - b.radius || a.alpha - b.alpha);
  }

  it('is a flat faint fill, then a hard step to a solid stroke: no ramp', () => {
    const rings = ringsAt(4);
    const fill = rings.filter((ring) => ring.alpha < 0.5);
    const stroke = rings.filter((ring) => ring.alpha >= 0.5);
    expect(new Set(fill.map((ring) => `${ring.alpha}|${ring.shade}`)).size).toBe(1);
    expect(new Set(stroke.map((ring) => `${ring.alpha}|${ring.shade}`)).size).toBe(1);
    expect(fill[0]?.alpha).toBeGreaterThan(0);
    expect(fill[0]?.alpha).toBeLessThan(0.15);
    expect(stroke[0]?.alpha).toBeGreaterThan(0.75);
    // The fill ends exactly where the stroke starts: a zero-width step, nothing blends between them.
    expect(fill.at(-1)?.radius).toBeCloseTo(stroke[0]?.radius ?? NaN, 5);
  });

  it.each([2, 4.5, 8])('has a stroke as wide as the health-bar frame at range %d', (range) => {
    const rings = ringsAt(range);
    const stroke = rings.filter((ring) => ring.alpha >= 0.5).map((ring) => ring.radius);
    expect(RANGE_STROKE).toBe(HEALTH_BAR_FRAME);
    expect(Math.max(...stroke)).toBeCloseTo(range, 5);
    expect(Math.max(...stroke) - Math.min(...stroke)).toBeCloseTo(HEALTH_BAR_FRAME, 5);
  });

  it('insets stroke vertices in the shader by the width over the circle scale, read from modelMatrix', () => {
    const shader = insetStrokeShader(ShaderLib.basic.vertexShader);
    expect(shader).toContain('attribute float strokeInset;');
    const begin = shader.indexOf('#include <begin_vertex>');
    const inset = shader.indexOf(`transformed.xz *= 1.0 - strokeInset * ${RANGE_STROKE.toFixed(6)} / length(modelMatrix[0].xyz);`);
    expect(begin).toBeGreaterThan(-1);
    expect(inset).toBeGreaterThan(begin);
  });

  it('keeps the stroke inset in the ghost and blocked looks, whose materials are clones', () => {
    const range = createModel('indicator.range');
    const [mesh] = meshes(range);
    if (mesh === undefined || !(mesh.material instanceof MeshBasicMaterial)) throw new Error('expected a mesh');
    const original = mesh.material;
    for (const look of ['ghost', 'blocked'] as const) {
      setLook(range, look);
      expect(mesh.material).not.toBe(original);
      expect(mesh.material).toBeInstanceOf(original.constructor);
      if (!(mesh.material instanceof MeshBasicMaterial)) throw new Error('expected MeshBasicMaterial');
      expect(mesh.material.customProgramCacheKey()).toBe(original.customProgramCacheKey());
      expect(mesh.material.onBeforeCompile).toBe(original.onBeforeCompile);
    }
    setLook(range, 'none');
  });
});

describe('indicator.tile', () => {
  it('is a 1×1 outline', () => {
    const size = sizeOf(createModel('indicator.tile'));
    expect(size.x).toBeCloseTo(1, 6);
    expect(size.z).toBeCloseTo(1, 6);
  });
});

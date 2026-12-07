import { Box3, Line3, Matrix4, Mesh, MeshBasicMaterial, ShaderLib, Triangle, Vector2, Vector3, type Object3D } from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createIsoCamera } from '../camera.ts';
import { HEALTH_BAR_FRAME } from './healthbar.ts';
import { createModel } from './index.ts';
import {
  DASH_DUTY,
  DASH_PERIOD,
  INDICATOR_STROKE,
  dashFragmentShader,
  strokeOffset,
  strokeVertexShader,
} from './indicators.ts';
import { setLook } from './looks.ts';

const IDS = ['indicator.range', 'indicator.tile'] as const;

function meshes(model: Object3D): Mesh[] {
  const found: Mesh[] = [];
  model.traverse((child) => {
    if (child instanceof Mesh) found.push(child);
  });
  return found;
}

function meshOf(id: string): Mesh {
  const [mesh] = meshes(createModel(id));
  if (mesh === undefined) throw new Error(`${id} has no mesh`);
  return mesh;
}

function sizeOf(model: Object3D): Vector3 {
  return new Box3().setFromObject(model).getSize(new Vector3());
}

interface Vertex {
  readonly position: Vector3;
  readonly alpha: number;
  readonly shade: number;
  readonly inset: boolean;
  readonly edgeIn: Vector2;
  readonly edgeOut: Vector2;
}

function verticesOf(mesh: Mesh): Vertex[] {
  const { geometry } = mesh;
  const position = geometry.getAttribute('position');
  const color = geometry.getAttribute('color');
  const inset = geometry.getAttribute('strokeInset');
  const edgeIn = geometry.getAttribute('edgeIn');
  const edgeOut = geometry.getAttribute('edgeOut');
  return Array.from({ length: position.count }, (_, i) => ({
    position: new Vector3().fromBufferAttribute(position, i),
    alpha: color.getW(i),
    shade: color.getX(i),
    inset: inset.getX(i) === 1,
    edgeIn: new Vector2(edgeIn.getX(i), edgeIn.getY(i)),
    edgeOut: new Vector2(edgeOut.getX(i), edgeOut.getY(i)),
  }));
}

/** The game's camera at a window size; the view matrix is all the stroke depends on. */
function viewAt(width: number, height: number): Matrix4 {
  const iso = createIsoCamera();
  iso.fit(16);
  iso.apply({ center: { x: 8, y: 6 }, zoom: 1 }, width, height);
  return iso.camera.matrixWorldInverse;
}

/** Scaled and placed like `overlay.ts` does: at a tile, x and z scaled by `scale`. */
function placed(scale: number): Matrix4 {
  return new Matrix4().makeTranslation(6.5, 0.02, -3.5).multiply(new Matrix4().makeScale(scale, 1, scale));
}

/**
 * On-screen stroke width at every edge vertex: view-space distance from the inset vertex, moved by `strokeOffset`, to
 * the lines of the two outline edges through the outer vertex. View units are screen pixels times one factor.
 */
function strokeWidths(mesh: Mesh, view: Matrix4, model: Matrix4): number[] {
  const toView = (world: Vector3): Vector3 => world.clone().applyMatrix4(view).setZ(0);
  const widths: number[] = [];
  for (const vertex of verticesOf(mesh).filter((v) => v.inset && v.alpha > 0.5)) {
    const outer = vertex.position.clone().applyMatrix4(model);
    const offset = strokeOffset(view, model, new Vector2(vertex.position.x, vertex.position.z), vertex.edgeIn, vertex.edgeOut);
    const inner = toView(outer.clone().add(new Vector3(offset.x, 0, offset.y)));
    for (const edge of [vertex.edgeIn, vertex.edgeOut]) {
      const along = new Vector3(edge.x, 0, edge.y).transformDirection(model).add(outer);
      const line = new Line3(toView(outer), toView(along));
      widths.push(line.closestPointToPoint(inner, false, new Vector3()).distanceTo(inner));
    }
  }
  return widths;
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

  it('lies flat on the ground, just above it, centred on its origin', () => {
    const box = new Box3().setFromObject(createModel(id));
    const centre = box.getCenter(new Vector3());
    expect(box.max.y - box.min.y).toBeLessThan(1e-6);
    expect(box.min.y).toBeGreaterThan(0);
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

  it('is a flat faint fill, then a hard step to a solid stroke on the edge: no ramp', () => {
    const vertices = verticesOf(meshOf(id));
    const fill = vertices.filter((v) => v.alpha < 0.5);
    const stroke = vertices.filter((v) => v.alpha >= 0.5);
    expect(new Set(fill.map((v) => `${v.alpha}|${v.shade}`)).size).toBe(1);
    expect(new Set(stroke.map((v) => `${v.alpha}|${v.shade}`)).size).toBe(1);
    expect(fill[0]?.alpha).toBeGreaterThan(0);
    expect(fill[0]?.alpha).toBeLessThan(0.15);
    expect(stroke[0]?.alpha).toBeGreaterThan(0.75);
    // Fill and stroke meet at the inset ring: every outer fill vertex has a stroke vertex at the same spot, moved
    // by the same offset, so the step between them has zero width.
    const key = (v: Vertex): string => `${v.position.x.toFixed(6)},${v.position.z.toFixed(6)}`;
    const strokeInner = new Set(stroke.filter((v) => v.inset).map(key));
    const fillOuter = fill.filter((v) => v.inset);
    expect(fillOuter.length).toBeGreaterThan(0);
    for (const v of fillOuter) expect(strokeInner.has(key(v))).toBe(true);
    // The stroke starts on the shape's edge; only the shader moves it in.
    const reach = (v: Vertex): number =>
      id === 'indicator.range'
        ? Math.hypot(v.position.x, v.position.z)
        : Math.max(Math.abs(v.position.x), Math.abs(v.position.z));
    const edge = Math.max(...vertices.map(reach));
    for (const v of stroke) expect(reach(v)).toBeCloseTo(edge, 6);
  });

  it.each([
    [1280, 720],
    [1920, 1080],
    [800, 1200],
  ])('has a stroke as thick on screen as the health-bar frame, all the way round, at %d×%d', (width, height) => {
    expect(INDICATOR_STROKE).toBe(HEALTH_BAR_FRAME);
    const scales = id === 'indicator.range' ? [2, 4.5, 8] : [1];
    for (const scale of scales) {
      const widths = strokeWidths(meshOf(id), viewAt(width, height), placed(scale));
      expect(widths.length).toBeGreaterThan(0);
      for (const w of widths) expect(w).toBeCloseTo(HEALTH_BAR_FRAME, 5);
    }
  });

  it('keeps the stroke in the ghost and blocked looks, whose materials are clones', () => {
    const model = createModel(id);
    const [mesh] = meshes(model);
    if (mesh === undefined || !(mesh.material instanceof MeshBasicMaterial)) throw new Error('expected a mesh');
    const original = mesh.material;
    for (const look of ['ghost', 'blocked'] as const) {
      setLook(model, look);
      expect(mesh.material).not.toBe(original);
      expect(mesh.material).toBeInstanceOf(original.constructor);
      if (!(mesh.material instanceof MeshBasicMaterial)) throw new Error('expected MeshBasicMaterial');
      expect(mesh.material.onBeforeCompile === original.onBeforeCompile, 'same shader hook').toBe(true);
      expect(mesh.material.customProgramCacheKey()).toBe(original.customProgramCacheKey());
    }
    setLook(model, 'none');
  });

  it('shares geometry and material between instances', () => {
    const [a, b] = [meshes(createModel(id)), meshes(createModel(id))];
    for (let i = 0; i < a.length; i++) {
      expect(a[i]?.geometry).toBe(b[i]?.geometry);
      expect(a[i]?.material).toBe(b[i]?.material);
    }
  });
});

describe('stroke shader', () => {
  it('moves only stroke vertices, in world space, replacing three.js projection', () => {
    const shader = strokeVertexShader(ShaderLib.basic.vertexShader);
    expect(shader).toContain('attribute float strokeInset;');
    expect(shader).toContain('attribute vec2 edgeIn;');
    expect(shader).toContain('attribute vec2 edgeOut;');
    expect(shader).not.toContain('#include <project_vertex>');
    expect(shader).toContain('strokeWorld.xz += strokeOffset(position.xz, edgeIn, edgeOut);');
    expect(shader).toContain(`* ${HEALTH_BAR_FRAME.toFixed(6)};`);
    expect(shader.indexOf('#include <begin_vertex>')).toBeLessThan(shader.indexOf('vec4 strokeWorld'));
    expect(shader).not.toContain('vDash');
  });

  it('dashes only the stroke, by a whole number of world-sized dashes per turn, when dashed', () => {
    const vertex = strokeVertexShader(ShaderLib.basic.vertexShader, true);
    expect(vertex).toContain('vDashLocal = position.xz;');
    expect(vertex).toContain('vDashScale = length(modelMatrix[0].xyz);');

    const fragment = dashFragmentShader(ShaderLib.basic.fragmentShader);
    expect(fragment).toContain('varying vec2 vDashLocal;');
    expect(fragment.indexOf('#include <color_fragment>')).toBeLessThan(fragment.indexOf('if (vColor.a > 0.5)'));
    expect(fragment).toContain(`floor(PI2 * vDashScale / ${DASH_PERIOD.toFixed(6)} + 0.5)`);
    expect(fragment).toContain(`> ${DASH_DUTY.toFixed(6)}) discard;`);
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

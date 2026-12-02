import { Box3, Color, Matrix4, Mesh, MeshBasicMaterial, Vector3 } from 'three';
import { CAMERA_ROTATION } from '../camera.ts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createModel } from './index.ts';
import { MARKER_OUTLINE } from './marker.ts';
import { PALETTE } from './palette.ts';

function marker(): Mesh {
  const object = createModel('marker.buildSite');
  if (!(object instanceof Mesh)) throw new Error('marker.buildSite is not a single mesh');
  return object;
}

/** Vertex colours are float32 copies of the palette's, so compare with a tolerance. */
function near(a: Color, b: Color): boolean {
  return Math.abs(a.r - b.r) + Math.abs(a.g - b.g) + Math.abs(a.b - b.b) < 1e-4;
}

describe('marker.buildSite', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('is registered: no placeholder, no warning', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const model = marker();

    expect(warn).not.toHaveBeenCalled();
    expect(model.material).toBeInstanceOf(MeshBasicMaterial);
  });

  it('is a flat down-arrow facing the camera, its tip at the origin and its outline just around it', () => {
    const model = marker();
    const position = model.geometry.getAttribute('position');
    // Back into the camera's frame: x right, y up on screen, z toward the camera.
    const toView = new Matrix4().makeRotationFromEuler(CAMERA_ROTATION).invert();
    const view = new Box3();
    const point = new Vector3();
    let tip = false;
    let lowest = new Vector3(0, Infinity, 0);
    let widest = new Vector3();
    for (let i = 0; i < position.count; i++) {
      point.fromBufferAttribute(position, i);
      if (point.length() < 1e-6) tip = true;
      point.applyMatrix4(toView);
      view.expandByPoint(point);
      if (point.y < lowest.y) lowest = point.clone();
      if (Math.abs(point.x) > Math.abs(widest.x)) widest = point.clone();
    }
    const size = view.getSize(new Vector3());

    expect(tip).toBe(true);
    expect(size.z).toBeLessThan(0.02);
    expect(size.y).toBeGreaterThan(0.4);
    expect(size.y).toBeLessThan(0.7);
    expect(size.x).toBeLessThan(size.y);
    // Down-pointing: it narrows to a point at the bottom, under the head, its widest part.
    expect(lowest.x).toBeCloseTo(0, 5);
    expect(lowest.y).toBeLessThan(0);
    expect(lowest.y).toBeGreaterThan(-3 * MARKER_OUTLINE);
    expect(widest.y).toBeLessThan(view.max.y * 0.6);
    expect(new Box3().setFromObject(model).max.y).toBeGreaterThan(0.3);
  });

  it('is gold with a dark outline, unlit and out of the shadow pass so it reads the same in shadow', () => {
    const model = marker();
    const color = model.geometry.getAttribute('color');
    const outline = new Color(PALETTE.healthFrame);
    const gold = new Color(PALETTE.gold);

    const goldHue = gold.getHSL({ h: 0, s: 0, l: 0 }).h;
    let dark = 0;
    let goldish = 0;
    const vertex = new Color();
    const hsl = { h: 0, s: 0, l: 0 };
    for (let i = 0; i < color.count; i++) {
      vertex.fromBufferAttribute(color, i);
      if (near(vertex, outline)) dark++;
      // Gradient and baked light vary it, within ~15° of gold's hue and saturated, never grey.
      else if (Math.abs(vertex.getHSL(hsl).h - goldHue) < 15 / 360 && hsl.s > 0.5) goldish++;
    }

    expect(dark).toBeGreaterThan(0);
    expect(goldish + dark).toBe(color.count);
    expect(model.castShadow).toBe(false);
    expect(model.receiveShadow).toBe(false);
  });

  it('shares geometry and material between markers, so a dropped one leaves nothing to dispose', () => {
    const a = marker();
    const b = marker();

    expect(a.geometry).toBe(b.geometry);
    expect(a.material).toBe(b.material);
    expect(a.children).toHaveLength(0);
  });

  it('stays within a few hundred triangles in one draw call', () => {
    const geometry = marker().geometry;
    const triangles = (geometry.index?.count ?? geometry.getAttribute('position').count) / 3;

    expect(triangles).toBeLessThan(400);
    expect(geometry.groups.length).toBeLessThanOrEqual(1);
  });
});

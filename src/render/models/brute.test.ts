import { Box3, Mesh, Object3D, Raycaster, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { HIT_HEIGHT } from '../../sim/index.ts';
import { BRUTE_STRIDE, bruteWalkPose, setBruteWalkPhase } from './brute.ts';
import { GRUNT_STRIDE } from './grunt.ts';
import { createModel, setLook } from './index.ts';
import { PartsMaterial } from './merge.ts';
import { LONG_TEST_TIMEOUT_MS } from '../../../tests/support/timeouts.ts';

const SAMPLES = Array.from({ length: 200 }, (_, i) => i / 200);
const EPSILON = 1e-4;
/** Half the footprint the brute stands in, upright: ~0.9 tiles, a margin inside the path. */
const HALF_FOOTPRINT = 0.45;
/** Half the 1-tile path (#180): the waddle may lean the arms a little past the footprint, never off the path. */
const HALF_PATH = 0.5;
/** Where the legs meet the belt: the waddle's axis. */
const HIP_HEIGHT = 0.3;
/** Smaller than the grunt's 6°, for the heavier body (#213). */
const WADDLE_DEGREES = 4;

function meshes(object: Object3D): Mesh[] {
  const found: Mesh[] = [];
  object.traverse((child) => {
    if (child instanceof Mesh) found.push(child);
  });
  return found;
}

function single(assetId: string): Mesh {
  const model = createModel(assetId);
  if (!(model instanceof Mesh)) throw new Error(`${assetId} is not a single mesh`);
  return model;
}

function brute(): Mesh {
  return single('enemy.brute');
}

function posed(model: Mesh): Vector3[] {
  const count = model.geometry.getAttribute('position').count;
  return Array.from({ length: count }, (_, i) => model.getVertexPosition(i, new Vector3()));
}

/** Bounds of the model as posed now, through three's own morph maths (as the vertex shader does). */
function posedBounds(model: Mesh): Box3 {
  return new Box3().setFromPoints(posed(model));
}

describe('enemy.brute', () => {
  it('is one mesh: one draw call, casting a shadow, within a few hundred triangles', () => {
    const model = brute();
    expect(meshes(model)).toHaveLength(1);
    expect(model.name).toBe('enemy.brute');
    expect(model.castShadow).toBe(true);
    expect(model.material).toBeInstanceOf(PartsMaterial);
    expect((model.geometry.index?.count ?? 0) / 3).toBeLessThan(600);
  });

  it('is clearly bigger than the grunt: ~1.4× as tall and wider', () => {
    const grunt = posedBounds(single('enemy.grunt')).getSize(new Vector3());
    const size = posedBounds(brute()).getSize(new Vector3());
    expect(size.y / grunt.y).toBeGreaterThan(1.3);
    expect(size.y / grunt.y).toBeLessThan(1.5);
    expect(size.z / grunt.z).toBeGreaterThan(1.2);
  });

  it('stands in a 0.9-tile footprint upright and stays on the 1-tile path in every pose', () => {
    const model = brute();
    for (const phase of SAMPLES) {
      setBruteWalkPhase(model, phase);
      const bounds = posedBounds(model);
      const upright = Math.abs(bruteWalkPose(phase).sway) < 1e-9;
      expect(bounds.min.x).toBeGreaterThanOrEqual(-HALF_FOOTPRINT);
      expect(bounds.max.x).toBeLessThanOrEqual(HALF_FOOTPRINT);
      const half = upright ? HALF_FOOTPRINT : HALF_PATH;
      expect(bounds.min.z).toBeGreaterThanOrEqual(-half);
      expect(bounds.max.z).toBeLessThanOrEqual(half);
      expect(bounds.min.y).toBeCloseTo(0, 6);
    }
  });

  it.each([0.1, 0.25, 0.5, 0.75, 0.9])('moves the legs rigidly and sways the body about the hips at phase %s', (phase) => {
    const model = brute();
    setBruteWalkPhase(model, phase);
    const pose = bruteWalkPose(phase);
    const position = model.geometry.getAttribute('position');
    let body = 0;
    for (let i = 0; i < position.count; i++) {
      const rest = new Vector3().fromBufferAttribute(position, i);
      const offset = model.getVertexPosition(i, new Vector3()).sub(rest);
      const foot = rest.z < 0 ? pose.left : pose.right;
      const isFoot = offset.distanceTo(new Vector3(foot.x, foot.y, 0)) < 1e-6;
      // Body: bobbed, then leaned about the x axis through the hips (linearised rotation).
      const leaned = new Vector3(0, pose.bob - rest.z * pose.sway, (rest.y - HIP_HEIGHT) * pose.sway);
      // Soles never sway; everything above the legs does.
      if (rest.y < 1e-9) expect(isFoot).toBe(true);
      if (rest.y > HIP_HEIGHT + 0.01) expect(offset.distanceTo(leaned)).toBeLessThan(1e-6);
      if (!isFoot) {
        expect(offset.distanceTo(leaned)).toBeLessThan(1e-6);
        body++;
      }
    }
    expect(body).toBeGreaterThan(position.count / 2);
  });

  it(`leans ${WADDLE_DEGREES}° over the planted foot`, () => {
    const leans = SAMPLES.map((phase) => bruteWalkPose(phase).sway);
    expect(Math.max(...leans.map(Math.abs))).toBeCloseTo((WADDLE_DEGREES * Math.PI) / 180, 4);
    for (const [i, phase] of SAMPLES.entries()) {
      const pose = bruteWalkPose(phase);
      const lean = leans[i] ?? Number.NaN;
      // Left foot (-z) planted: lean toward -z.
      if (pose.left.y === 0 && pose.right.y > 0) expect(lean).toBeLessThan(0);
      if (pose.right.y === 0 && pose.left.y > 0) expect(lean).toBeGreaterThan(0);
    }
  });

  it('keeps every pose inside its geometry bounds', () => {
    const model = brute();
    const bounds = model.geometry.boundingBox ?? new Box3();
    for (const phase of SAMPLES) {
      setBruteWalkPhase(model, phase);
      for (const point of posed(model)) expect(bounds.containsPoint(point)).toBe(true);
    }
  }, LONG_TEST_TIMEOUT_MS);

  it('puts its body at the bolt hit height, so bolts land in the belly', () => {
    const model = brute();
    model.updateMatrixWorld();
    // Rays through the centre at hit height, from front and back and both sides: the hit point is inside the body.
    for (const direction of [new Vector3(-1, 0, 0), new Vector3(1, 0, 0), new Vector3(0, 0, 1), new Vector3(0, 0, -1)]) {
      const origin = direction.clone().multiplyScalar(-2).setY(HIT_HEIGHT);
      const hits = new Raycaster(origin, direction).intersectObject(model, false);
      expect(hits[0]?.point.distanceTo(new Vector3(0, HIT_HEIGHT, 0))).toBeGreaterThan(0.25);
    }
  });

  it('puts the health-bar anchor above the top of the model in every pose', () => {
    const model = brute();
    const anchor = model.getObjectByName('healthBarAnchor');
    if (anchor === undefined) throw new Error('no healthBarAnchor');
    for (const phase of SAMPLES) {
      setBruteWalkPhase(model, phase);
      expect(anchor.position.y).toBeGreaterThan(posedBounds(model).max.y + 0.1);
    }
  });

  it("doesn't slide: driven by distance / BRUTE_STRIDE, the planted foot stays put on the ground", () => {
    const model = brute();
    const lowest = (points: readonly Vector3[], side: number): Vector3[] =>
      points.filter((point) => Math.sign(point.z) === side && point.y < 1e-9);
    for (const side of [-1, 1]) {
      let checked = 0;
      for (const phase of SAMPLES) {
        const distance = phase * BRUTE_STRIDE;
        setBruteWalkPhase(model, distance / BRUTE_STRIDE);
        const now = lowest(posed(model), side);
        setBruteWalkPhase(model, (distance + EPSILON) / BRUTE_STRIDE);
        const later = lowest(posed(model), side);
        if (now.length === 0 || later.length !== now.length) continue;
        checked++;
        // World x = distance walked + model x: unchanged for every sole vertex while the foot is planted.
        for (let i = 0; i < now.length; i++) {
          expect(distance + EPSILON + (later[i]?.x ?? Number.NaN)).toBeCloseTo(distance + (now[i]?.x ?? Number.NaN), 9);
        }
      }
      expect(checked).toBeGreaterThan(SAMPLES.length * 0.45);
    }
  });

  it('takes longer strides than the grunt, with each foot planted half the cycle', () => {
    expect(BRUTE_STRIDE).toBeGreaterThan(GRUNT_STRIDE);
    for (const foot of ['left', 'right'] as const) {
      const planted = SAMPLES.filter((phase) => bruteWalkPose(phase)[foot].y === 0).length;
      expect(planted).toBeGreaterThan(SAMPLES.length * 0.45);
      expect(planted).toBeLessThan(SAMPLES.length * 0.55);
    }
  });

  it('poses each brute on its own, sharing geometry and material', () => {
    const a = brute();
    const b = brute();
    setBruteWalkPhase(a, 0.25);
    setBruteWalkPhase(b, 0.75);
    expect(a.morphTargetInfluences).not.toEqual(b.morphTargetInfluences);
    expect(a.geometry).toBe(b.geometry);
    expect(a.material).toBe(b.material);
  });

  it('refuses objects that are not brutes', () => {
    expect(() => setBruteWalkPhase(createModel('enemy.grunt'), 0)).toThrow(/not an enemy.brute/);
    expect(() => setBruteWalkPhase(new Object3D(), 0)).toThrow(/not an enemy.brute/);
  });

  it('outlines the walking legs: the selected hull shares the morphs and the pose', () => {
    const model = brute();
    setLook(model, 'selected');
    const hull = model.children.find((child) => child.name === 'look.outline');
    if (!(hull instanceof Mesh)) throw new Error('no outline hull');
    setBruteWalkPhase(model, 0.3);
    expect(hull.morphTargetInfluences).toBe(model.morphTargetInfluences);
    expect(hull.geometry.morphAttributes.position).toBe(model.geometry.morphAttributes.position);
  });
});

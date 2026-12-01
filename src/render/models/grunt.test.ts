import { Box3, Mesh, Object3D, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { GRUNT_STRIDE, setWalkPhase, walkPose, type FootPose } from './grunt.ts';
import { createModel, setLook } from './index.ts';
import { PartsMaterial } from './merge.ts';

const SAMPLES = Array.from({ length: 200 }, (_, i) => i / 200);
const EPSILON = 1e-4;
/** Where the legs meet the body: the waddle's axis. */
const HIP_HEIGHT = 0.12;
const WADDLE_DEGREES = 6;

function meshes(object: Object3D): Mesh[] {
  const found: Mesh[] = [];
  object.traverse((child) => {
    if (child instanceof Mesh) found.push(child);
  });
  return found;
}

function grunt(): Mesh {
  const model = createModel('enemy.grunt');
  if (!(model instanceof Mesh)) throw new Error('enemy.grunt is not a single mesh');
  return model;
}

/** Rest and posed positions of every vertex, posed through three's own morph maths (as the vertex shader does). */
function vertices(model: Mesh): { rest: Vector3; posed: Vector3 }[] {
  const position = model.geometry.getAttribute('position');
  return Array.from({ length: position.count }, (_, i) => ({
    rest: new Vector3().fromBufferAttribute(position, i),
    posed: model.getVertexPosition(i, new Vector3()),
  }));
}

function onGround(point: Vector3): boolean {
  return Math.abs(point.y) < 1e-9;
}

function near(a: Vector3, b: Vector3): boolean {
  return a.distanceTo(b) < 1e-6;
}

function expectPose(actual: FootPose, expected: FootPose): void {
  expect(actual.x).toBeCloseTo(expected.x, 9);
  expect(actual.y).toBeCloseTo(expected.y, 9);
}

describe('enemy.grunt', () => {
  it('is one mesh: one draw call, casting a shadow', () => {
    const model = grunt();
    expect(meshes(model)).toHaveLength(1);
    expect(model.castShadow).toBe(true);
    expect(model.material).toBeInstanceOf(PartsMaterial);
    expect(model.getObjectByName('healthBarAnchor')).toBeDefined();
  });

  it('stands at phase 0 exactly as when no phase was set', () => {
    const fresh = grunt();
    const before = vertices(fresh).map(({ posed }) => posed);
    setWalkPhase(fresh, 0);
    expect(vertices(fresh).map(({ posed }) => posed)).toEqual(before);
    // Both feet down; nothing above the feet moved.
    for (const { rest, posed } of vertices(fresh)) {
      if (onGround(rest)) expect(onGround(posed)).toBe(true);
      if (rest.y > 0.2) expect(posed).toEqual(rest);
    }
  });

  it.each([0.1, 0.25, 0.5, 0.75, 0.9])('moves the feet rigidly and sways the body about the hips at phase %s', (phase) => {
    const model = grunt();
    setWalkPhase(model, phase);
    const pose = walkPose(phase);
    const all = vertices(model);
    expect(all.filter(({ rest }) => onGround(rest))).toHaveLength(24);
    let body = 0;
    for (const { rest, posed } of all) {
      const offset = posed.clone().sub(rest);
      const foot = rest.z < 0 ? pose.left : pose.right;
      // Body: bobbed, then leaned about the x axis through the hips (linearised rotation).
      const leaned = new Vector3(0, pose.bob - rest.z * pose.sway, (rest.y - HIP_HEIGHT) * pose.sway);
      const isFoot = Math.abs(offset.z) < 1e-9 && near(offset, new Vector3(foot.x, foot.y, 0));
      // Foot soles are the only vertices on the ground, and they never sway; left is -z.
      if (onGround(rest)) expect(isFoot).toBe(true);
      if (rest.y > 0.2) expect(near(offset, leaned)).toBe(true);
      if (!isFoot) {
        expect(near(offset, leaned)).toBe(true);
        body++;
      }
    }
    expect(body).toBeGreaterThan(all.length / 2);
  });

  it(`leans ${WADDLE_DEGREES}° over the planted foot, once each way per cycle`, () => {
    const leans = SAMPLES.map((phase) => walkPose(phase).sway);
    expect(Math.max(...leans.map(Math.abs))).toBeCloseTo((WADDLE_DEGREES * Math.PI) / 180, 4);
    for (const [i, phase] of SAMPLES.entries()) {
      const pose = walkPose(phase);
      const lean = leans[i] ?? Number.NaN;
      // Left foot (-z) planted: lean toward -z. Upright where the weight changes feet.
      if (pose.left.y === 0 && pose.right.y > 0) expect(lean).toBeLessThan(0);
      if (pose.right.y === 0 && pose.left.y > 0) expect(lean).toBeGreaterThan(0);
    }
    expect(walkPose(0).sway).toBeCloseTo(0, 9);
    expect(walkPose(0.5).sway).toBeCloseTo(0, 9);
  });

  it('keeps every pose inside its bounds', () => {
    const model = grunt();
    const bounds = model.geometry.boundingBox ?? new Box3().setFromObject(model);
    for (const phase of SAMPLES) {
      setWalkPhase(model, phase);
      for (const { posed } of vertices(model)) expect(bounds.containsPoint(posed)).toBe(true);
    }
  });

  it('builds nothing when posed: same material, no shader rebuild', () => {
    const model = grunt();
    const { material, geometry } = model;
    const version = model.material instanceof PartsMaterial ? model.material.version : -1;
    for (const phase of SAMPLES) setWalkPhase(model, phase);
    expect(model.material).toBe(material);
    expect(model.geometry).toBe(geometry);
    expect(model.material instanceof PartsMaterial && model.material.version).toBe(version);
  });

  it('poses each grunt on its own', () => {
    const a = grunt();
    const b = grunt();
    setWalkPhase(a, 0.25);
    setWalkPhase(b, 0.75);
    expect(a.morphTargetInfluences).not.toEqual(b.morphTargetInfluences);
    expect(a.geometry).toBe(b.geometry);
    expect(a.material).toBe(b.material);
  });

  it('refuses objects that are not grunts', () => {
    expect(() => setWalkPhase(createModel('tower.basic'), 0)).toThrow(/not an enemy.grunt/);
    expect(() => setWalkPhase(new Object3D(), 0)).toThrow(/not an enemy.grunt/);
  });

  describe('looks', () => {
    it('outlines the walking, swaying grunt: the hull shares the morphs and the pose', () => {
      const model = grunt();
      setLook(model, 'selected');
      const hull = model.children.find((child) => child.name === 'look.outline');
      if (!(hull instanceof Mesh)) throw new Error('no outline hull');

      expect(hull.geometry.morphAttributes.position).toBe(model.geometry.morphAttributes.position);
      expect(hull.geometry.morphTargetsRelative).toBe(true);
      setWalkPhase(model, 0.3);
      expect(hull.morphTargetInfluences).toBe(model.morphTargetInfluences);
      // Feet and body alike: every vertex, so the hull follows the sway too.
      for (let i = 0; i < model.geometry.getAttribute('position').count; i++) {
        expect(hull.getVertexPosition(i, new Vector3())).toEqual(model.getVertexPosition(i, new Vector3()));
      }
    });

    it('keeps the vertex-coloured emissive in the hover clone', () => {
      const model = grunt();
      const original = model.material;
      setLook(model, 'hover');
      const hover = model.material;
      expect(hover).not.toBe(original);
      expect(hover).toBeInstanceOf(PartsMaterial);
      if (!(hover instanceof PartsMaterial) || !(original instanceof PartsMaterial)) return;
      expect(hover.vertexColors).toBe(true);
      expect(hover.emissive.getHex()).not.toBe(0);
      expect(hover.customProgramCacheKey()).toBe(original.customProgramCacheKey());
    });
  });
});

describe('walkPose', () => {
  it('is periodic: phase p and p + 1 match', () => {
    for (const phase of [...SAMPLES, -0.3, -2.75, 7.6]) {
      const a = walkPose(phase);
      const b = walkPose(phase + 1);
      expectPose(a.left, b.left);
      expectPose(a.right, b.right);
      expect(a.bob).toBeCloseTo(b.bob, 9);
      expect(a.sway).toBeCloseTo(b.sway, 9);
    }
  });

  it('runs the feet half a cycle apart', () => {
    for (const phase of SAMPLES) {
      expectPose(walkPose(phase).right, walkPose(phase + 0.5).left);
      expectPose(walkPose(phase + 0.5).right, walkPose(phase).left);
    }
  });

  it("doesn't slide: a planted foot moves back exactly as fast as the grunt walks", () => {
    for (const phase of SAMPLES) {
      const distance = phase * GRUNT_STRIDE;
      const now = walkPose(distance / GRUNT_STRIDE);
      const later = walkPose((distance + EPSILON) / GRUNT_STRIDE);
      for (const foot of ['left', 'right'] as const) {
        if (now[foot].y > 0 || later[foot].y > 0) continue;
        // Ground position = walked distance + foot offset: unchanged while planted.
        expect(distance + EPSILON + later[foot].x).toBeCloseTo(distance + now[foot].x, 9);
      }
    }
  });

  it('lifts a foot only while it swings forward, and plants it half the cycle', () => {
    for (const foot of ['left', 'right'] as const) {
      let lifted = 0;
      for (const phase of SAMPLES) {
        const now = walkPose(phase)[foot];
        const forward = walkPose(phase + EPSILON)[foot].x - now.x > 0;
        expect(now.y).toBeGreaterThanOrEqual(0);
        if (now.y > 0) {
          lifted++;
          expect(forward).toBe(true);
        }
        if (!forward) expect(now.y).toBe(0);
      }
      expect(lifted).toBeGreaterThan(SAMPLES.length * 0.45);
      expect(lifted).toBeLessThan(SAMPLES.length * 0.55);
    }
  });
});

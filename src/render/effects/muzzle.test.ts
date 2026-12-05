import { Box3, Mesh, Scene, Vector3, type Object3D } from 'three';
import { describe, expect, it } from 'vitest';
import type { GameEvent } from '../../sim/index.ts';
import { muzzleTip } from '../arc.ts';
import { HIT_SECONDS } from './hit.ts';
import { createEffects } from './index.ts';
import { startEffects, UNTIMED } from './testing.ts';
import { createMuzzle, MUZZLE_SECONDS } from './muzzle.ts';

const DEG = Math.PI / 180;
const FRAME = 1 / 60;

const fired = (id: number, x = 6, y = 6, angle = 0, pitch = 0, tick = 40): GameEvent => ({
  type: 'towerFired',
  entity: id,
  x,
  y,
  angle,
  pitch,
  tick,
});

function puffs(scene: Scene): Object3D[] {
  return scene.children.filter((child) => child.name === 'effect.muzzle');
}

function pose(object: Object3D): number[] {
  const mesh = object instanceof Mesh ? object : undefined;
  const { x, y, z } = object.rotation;
  return [...object.position.toArray(), x, y, z, ...object.scale.toArray(), ...(mesh?.morphTargetInfluences ?? [])];
}

describe('effect.muzzle', () => {
  it.each([
    [0, 0],
    [Math.PI / 2, 20 * DEG],
    [-2.4, -7 * DEG],
    [1, 30 * DEG],
  ])('starts at the rest muzzle tip and points along the barrel (angle %f, pitch %f)', (angle, pitch) => {
    const scene = new Scene();
    createEffects(scene).handle([fired(3, 4, 7, angle, pitch)], UNTIMED);
    const [puff] = puffs(scene);
    if (puff === undefined) throw new Error('expected a puff');

    const tip = muzzleTip({ x: 4, y: 7 }, angle, pitch);
    expect(puff.position.x).toBeCloseTo(tip.x, 12);
    expect(puff.position.y).toBeCloseTo(tip.height, 12);
    expect(puff.position.z).toBeCloseTo(tip.y, 12);

    // Barrel space +x is the barrel's direction in scene space (sim y is scene z), whatever the seed's roll.
    puff.updateMatrixWorld(true);
    const forward = new Vector3(1, 0, 0).transformDirection(puff.matrixWorld);
    expect(forward.x).toBeCloseTo(Math.cos(pitch) * Math.cos(angle), 9);
    expect(forward.y).toBeCloseTo(Math.sin(pitch), 9);
    expect(forward.z).toBeCloseTo(Math.cos(pitch) * Math.sin(angle), 9);
  });

  it('is one mesh with no shadows, and smaller than effect.hit', () => {
    const effect = createMuzzle();
    effect.start(6, 6, 1);
    const meshes: Mesh[] = [];
    effect.object.traverse((child) => {
      if (child instanceof Mesh) meshes.push(child);
    });

    expect(meshes).toHaveLength(1);
    expect(meshes[0]?.castShadow).toBe(false);
    expect(meshes[0]?.receiveShadow).toBe(false);
    // effect.hit's flash peaks 0.38 across; the whole puff, at its largest scale, stays under twice that.
    const box = new Box3().setFromObject(meshes[0] ?? fail());
    // At its largest seeded size (×1.1) and swell (×1.4), relative to the scale setFromObject already applied.
    const span = box.getSize(new Vector3()).multiplyScalar((1.1 * 1.4) / (meshes[0]?.scale.x ?? fail()));
    expect(Math.max(span.x, span.y, span.z)).toBeLessThan(0.38 * 2);
  });

  it('bursts on the first frame, drifts out over its life, and ends quicker than effect.hit', () => {
    expect(MUZZLE_SECONDS).toBeLessThan(HIT_SECONDS);
    const effect = createMuzzle();
    effect.start(6, 6, 5);
    effect.aim(0.5, 10 * DEG);
    const mesh = effect.object instanceof Mesh ? effect.object : fail();

    expect(mesh.scale.x).toBeGreaterThan(0.8);
    let drift = mesh.morphTargetInfluences?.[0] ?? Number.NaN;
    expect(drift).toBe(0);
    for (let elapsed = FRAME; elapsed < MUZZLE_SECONDS - FRAME / 2; elapsed += FRAME) {
      expect(effect.update(FRAME)).toBe(true);
      const now = mesh.morphTargetInfluences?.[0] ?? Number.NaN;
      expect(now).toBeGreaterThan(drift);
      drift = now;
    }
    expect(drift).toBeGreaterThan(0.95);
    // Two frames, not one: summed frame times land a hair either side of MUZZLE_SECONDS.
    expect(effect.update(2 * FRAME)).toBe(false);
  });

  it('poses the same after one double frame as after two frames, so ×2 and ×4 match ×1', () => {
    const once = createMuzzle();
    const twice = createMuzzle();
    for (const effect of [once, twice]) {
      effect.start(6, 6, 11);
      effect.aim(1.2, 15 * DEG);
    }

    for (let frames = 0; frames < 5; frames++) {
      once.update(2 * FRAME);
      twice.update(FRAME);
      twice.update(FRAME);
      const [a, b] = [pose(once.object), pose(twice.object)];
      expect(a).toHaveLength(b.length);
      for (let i = 0; i < a.length; i++) expect(a[i]).toBeCloseTo(b[i] ?? Number.NaN, 9);
    }
  });

  it('does not move while paused (0 game seconds)', () => {
    const effect = createMuzzle();
    effect.start(6, 6, 9);
    effect.aim(0.3, 5 * DEG);
    effect.update(0.05);
    const frozen = pose(effect.object);

    for (let i = 0; i < 10; i++) expect(effect.update(0)).toBe(true);

    expect(pose(effect.object)).toEqual(frozen);
  });

  it('caps concurrent puffs by restarting the oldest, reuses finished ones, and clear removes them', () => {
    const scene = new Scene();
    const effects = createEffects(scene);

    startEffects(effects, Array.from({ length: 100 }, (_, i) => fired(i)));
    expect(puffs(scene)).toHaveLength(16);
    effects.update(MUZZLE_SECONDS);
    expect(scene.children).toHaveLength(0);

    startEffects(effects, [fired(1)]);
    const first = scene.children[0];
    effects.update(MUZZLE_SECONDS);
    startEffects(effects, [fired(2, 2, 3, Math.PI)]);
    expect(scene.children).toEqual([first]);
    expect(first?.position.x).toBeCloseTo(muzzleTip({ x: 2, y: 3 }, Math.PI, 0).x, 12);

    effects.clear();
    expect(scene.children).toHaveLength(0);
  });
});

function fail(): never {
  throw new Error('unexpected shape');
}

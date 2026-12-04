import { Mesh, Scene, Vector3, type Object3D } from 'three';
import { describe, expect, it } from 'vitest';
import { HIT_HEIGHT, type GameEvent } from '../../sim/index.ts';
import { boltPose, launchPitch, muzzleTip } from '../arc.ts';
import { createBolt } from '../models/bolt.ts';
import { HIT_SECONDS } from './hit.ts';
import { createEffects } from './index.ts';
import { UNTIMED } from './testing.ts';
import { createMiss, MISS_PUFF_SECONDS } from './miss.ts';

const missed = (id: number, x = 4, y = 2, heading = 0, speed = 8): GameEvent => ({
  type: 'projectileMissed',
  entity: id,
  x,
  y,
  heading,
  speed,
  tick: 30,
});
const FRAME = 1 / 60;

function part(object: Object3D, name: string): Object3D {
  const found = object.getObjectByName(name);
  if (found === undefined) throw new Error(`missing ${name}`);
  return found;
}

function parts(object: Object3D, name: string): Object3D[] {
  return object.children.filter((child) => child.name === name);
}

/** World-space centre and size of the visible bolt, or undefined once it's gone. */
function boltCentre(object: Object3D): Vector3 | undefined {
  const bolt = part(object, 'bolt');
  if (bolt.scale.x === 0) return undefined;
  object.updateMatrixWorld(true);
  return bolt.getWorldPosition(new Vector3());
}

function snapshot(object: Object3D): string {
  return JSON.stringify(object.children.map((child) => [child.position.toArray(), child.rotation.toArray(), child.scale.toArray()]));
}

/** Position, rotation and scale of every visible part, flattened; a hidden part keeps a stale pose nobody sees. */
function visiblePose(object: Object3D): number[] {
  return object.children
    .filter((child) => child.scale.x > 0)
    .flatMap((child) => [...child.position.toArray(), child.rotation.x, child.rotation.y, child.rotation.z, ...child.scale.toArray()]);
}

/** Largest scale on any visible part other than the bolt. */
function puffSize(object: Object3D): number {
  return Math.max(...object.children.filter((child) => child.name !== 'bolt').map((child) => child.scale.x));
}

describe('effect.miss', () => {
  it('plays one effect per projectileMissed, its bolt on the first frame where the projectile was last drawn', () => {
    const scene = new Scene();
    const effects = createEffects(scene);

    effects.handle([missed(1, 4, 2, Math.PI / 2), missed(2, 7.5, 1.5)], UNTIMED);

    expect(scene.children.map((child) => child.name)).toEqual(['effect.miss', 'effect.miss']);
    const [first, second] = scene.children;
    if (first === undefined || second === undefined) throw new Error('expected two effects');
    expect(boltCentre(first)?.toArray()).toEqual([4, HIT_HEIGHT, 2]);
    expect(boltCentre(second)?.toArray()).toEqual([7.5, HIT_HEIGHT, 1.5]);
  });

  it('draws the bolt as projectile.bolt at the yaw and nose-down pitch of the end of its arc', () => {
    const effect = createMiss();
    effect.start(4, 2, 7);
    effect.fly(1.2, 8);

    const bolt = part(effect.object, 'bolt');
    const model = bolt.children[0];
    const reference = createBolt();
    if (!(model instanceof Mesh)) throw new Error('expected the bolt model');
    expect(model.geometry).toBe(reference.geometry);
    expect(model.material).toBe(reference.material);
    const tower = { x: 0, y: 0 };
    const aim = { x: 3, y: 0 };
    const endPitch = boltPose(muzzleTip(tower, 0, launchPitch(tower, aim)), aim, 1).pitch;
    expect(bolt.rotation.y).toBeCloseTo(-1.2);
    expect(bolt.rotation.z).toBeCloseTo(endPitch);
    expect(endPitch).toBeLessThan(-0.4);
  });

  it.each([
    [0, 8],
    [2.5, 8],
    [-1, 3],
  ])('falls along heading %f at speed %f, nose going down, and reaches the ground within 0.3 s', (heading, speed) => {
    const effect = createMiss();
    effect.start(4, 2, 3);
    effect.fly(heading, speed);
    const bolt = part(effect.object, 'bolt');
    let previous = boltCentre(effect.object);
    let pitch = bolt.rotation.z;
    let elapsed = 0;

    while (previous !== undefined) {
      effect.update(FRAME);
      elapsed += FRAME;
      const now = boltCentre(effect.object);
      if (now === undefined) break;
      expect(now.y).toBeLessThan(previous.y);
      expect(bolt.rotation.z).toBeLessThan(pitch);
      const along = (now.x - 4) * Math.cos(heading) + (now.z - 2) * Math.sin(heading);
      expect(along).toBeCloseTo(speed * elapsed);
      previous = now;
      pitch = bolt.rotation.z;
    }

    expect(elapsed).toBeLessThanOrEqual(0.3);
    expect(previous?.y).toBeLessThan(0.15);
    expect(puffSize(effect.object)).toBeGreaterThan(0);
  });

  it('puffs smaller than effect.hit, starting the frame the bolt goes, then ends', () => {
    const effect = createMiss();
    effect.start(4, 2, 5);
    effect.fly(0, 8);
    expect(puffSize(effect.object)).toBe(0);

    while (boltCentre(effect.object) !== undefined) effect.update(FRAME);

    expect(puffSize(effect.object)).toBeGreaterThan(0.05);
    let peak = 0;
    for (let elapsed = 0; elapsed < MISS_PUFF_SECONDS - FRAME; elapsed += FRAME) {
      expect(effect.update(FRAME)).toBe(true);
      expect(boltCentre(effect.object)).toBeUndefined();
      for (const puff of parts(effect.object, 'puff')) {
        peak = Math.max(peak, puff.scale.x);
        expect(puff.position.y).toBeLessThan(0.15);
      }
    }
    // effect.hit's flash peaks at 0.38 on the same 0.5-radius base shape.
    expect(peak).toBeLessThan(0.38 / 2);
    expect(effect.update(FRAME * 2)).toBe(false);
  });

  it('lasts about as long as a hit plus the drop, and leaves the scene when done', () => {
    const scene = new Scene();
    const effects = createEffects(scene);

    effects.handle([missed(1)], UNTIMED);
    effects.update(0.2);
    expect(scene.children).toHaveLength(1);
    effects.update(HIT_SECONDS + MISS_PUFF_SECONDS);
    expect(scene.children).toHaveLength(0);
  });

  it.each([0, 1.4])('poses the same after one double frame as after two frames (heading %f), so ×2 and ×4 match ×1', (heading) => {
    const once = createMiss();
    const twice = createMiss();
    for (const effect of [once, twice]) {
      effect.start(4, 2, 11);
      effect.fly(heading, 8);
    }

    // Through the drop, the hand-over frame and the puff, to the end.
    let frames = 0;
    let running = true;
    while (running) {
      running = once.update(2 * FRAME);
      twice.update(FRAME);
      expect(twice.update(FRAME)).toBe(running);
      // A finished effect leaves the scene, so its last pose is never drawn.
      if (!running) break;
      const [a, b] = [visiblePose(once.object), visiblePose(twice.object)];
      expect(a).toHaveLength(b.length);
      for (let i = 0; i < a.length; i++) expect(a[i]).toBeCloseTo(b[i] ?? Number.NaN, 9);
      frames++;
    }
    expect(frames * 2 * FRAME).toBeGreaterThan(MISS_PUFF_SECONDS);
  });

  it('does not move while paused (0 game seconds)', () => {
    const effect = createMiss();
    effect.start(4, 2, 9);
    effect.fly(0.3, 8);
    effect.update(0.05);
    const frozen = snapshot(effect.object);

    for (let i = 0; i < 10; i++) expect(effect.update(0)).toBe(true);

    expect(snapshot(effect.object)).toBe(frozen);
  });

  it('caps concurrent misses by restarting the oldest, reuses finished ones, and clear removes them', () => {
    const scene = new Scene();
    const effects = createEffects(scene);

    effects.handle(Array.from({ length: 100 }, (_, i) => missed(i)), UNTIMED);
    expect(scene.children).toHaveLength(24);
    effects.clear();
    expect(scene.children).toHaveLength(0);

    effects.handle([missed(1)], UNTIMED);
    const first = scene.children[0];
    effects.update(1);
    effects.handle([missed(2, 1, 1, 2)], UNTIMED);
    expect(scene.children[0]).toBe(first);
    expect(first === undefined ? undefined : boltCentre(first)?.toArray()).toEqual([1, HIT_HEIGHT, 1]);
  });
});

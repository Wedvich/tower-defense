import { Scene, type Object3D } from 'three';
import { describe, expect, it } from 'vitest';
import type { GameEvent } from '../../sim/index.ts';
import { createEffects } from './index.ts';
import { UNTIMED } from './testing.ts';
import { createTowerLand, TOWER_LAND_SECONDS } from './towerLand.ts';

const landed = (id: number, x = 4.5, y = 2.5): GameEvent => ({ type: 'towerLanded', entity: id, x, y, tick: 22 });

function snapshot(object: Object3D): string {
  return JSON.stringify(object.children.map((child) => [child.position.toArray(), child.rotation.toArray(), child.scale.toArray()]));
}

describe('effect.towerLand', () => {
  it('plays one effect per towerLanded, at the event position', () => {
    const scene = new Scene();
    const effects = createEffects(scene);

    effects.handle([landed(1), landed(2, 7.5, 1.5)], UNTIMED);

    expect(scene.children.map((child) => child.name)).toEqual(['effect.towerLand', 'effect.towerLand']);
    expect(scene.children[1]?.position.x).toBe(7.5);
    expect(scene.children[1]?.position.z).toBe(1.5);
  });

  it.each([1, 2, 9, 687])('throws every bit clearly up and out early on (seed %i), then ends after its lifetime', (seed) => {
    const effect = createTowerLand();
    effect.start(4.5, 2.5, seed);
    const bits = effect.object.children.filter((child) => child.name === 'bit');
    const starts = bits.map((bit) => bit.position.clone());
    const peaks = bits.map(() => 0);
    const frame = 1 / 60;

    for (let elapsed = 0; elapsed < TOWER_LAND_SECONDS * 0.4; elapsed += frame) {
      effect.update(frame);
      for (let i = 0; i < bits.length; i++) peaks[i] = Math.max(peaks[i] ?? 0, bits[i]?.position.y ?? 0);
    }

    expect(bits.length).toBeGreaterThan(5);
    for (const peak of peaks) expect(peak).toBeGreaterThan(0.1);
    for (let i = 0; i < bits.length; i++) {
      const bit = bits[i];
      const start = starts[i];
      if (bit === undefined || start === undefined) throw new Error('missing start');
      expect(Math.hypot(bit.position.x, bit.position.z)).toBeGreaterThan(Math.hypot(start.x, start.z));
    }
    expect(effect.update(TOWER_LAND_SECONDS)).toBe(false);
  });

  it('lasts well under a second and leaves the scene when done', () => {
    expect(TOWER_LAND_SECONDS).toBeLessThanOrEqual(0.6);
    const scene = new Scene();
    const effects = createEffects(scene);

    effects.handle([landed(1)], UNTIMED);
    effects.update(TOWER_LAND_SECONDS * 0.5);
    expect(scene.children).toHaveLength(1);
    effects.update(TOWER_LAND_SECONDS * 0.5);
    expect(scene.children).toHaveLength(0);
  });

  it('does not move while paused (0 game seconds)', () => {
    const effect = createTowerLand();
    effect.start(4.5, 2.5, 9);
    effect.update(0.1);
    const frozen = snapshot(effect.object);

    for (let i = 0; i < 10; i++) expect(effect.update(0)).toBe(true);

    expect(snapshot(effect.object)).toBe(frozen);
  });

  it('caps concurrent landings by restarting the oldest, and clear removes them', () => {
    const scene = new Scene();
    const effects = createEffects(scene);

    effects.handle(Array.from({ length: 100 }, (_, i) => landed(i)), UNTIMED);
    expect(scene.children.length).toBeGreaterThan(0);
    expect(scene.children.length).toBeLessThanOrEqual(8);

    effects.clear();
    expect(scene.children).toHaveLength(0);
  });

  it('reuses a finished effect instead of building a new one', () => {
    const scene = new Scene();
    const effects = createEffects(scene);

    effects.handle([landed(1)], UNTIMED);
    const first = scene.children[0];
    effects.update(1);
    effects.handle([landed(2)], UNTIMED);

    expect(scene.children[0]).toBe(first);
  });

  it('varies the spread with the seed', () => {
    const a = createTowerLand();
    const b = createTowerLand();
    a.start(0, 0, 1);
    b.start(0, 0, 2);

    expect(snapshot(a.object)).not.toBe(snapshot(b.object));
  });
});

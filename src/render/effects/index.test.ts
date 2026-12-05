import { Mesh, Object3D, Scene } from 'three';
import { describe, expect, it } from 'vitest';
import type { GameEvent } from '../../sim/index.ts';
import { GOLD_TEXT_SECONDS } from './goldText.ts';
import { createEffects } from './index.ts';
import { UNTIMED } from './testing.ts';

const hit = (id: number, x = 2, y = 3, height = 0.6): GameEvent => ({
  type: 'enemyHit',
  entity: id,
  x,
  y,
  height,
  assetId: 'enemy.grunt',
  damage: 1,
  tick: 10,
});
const killed = (id: number, x = 2, y = 3, bounty = 2): GameEvent => ({ type: 'enemyKilled', entity: id, x, y, bounty, tick: 10 });

function sceneWithContent(): Scene {
  const scene = new Scene();
  scene.add(new Object3D(), new Object3D());
  return scene;
}

function meshes(object: Object3D): Mesh[] {
  const found: Mesh[] = [];
  object.traverse((child) => {
    if (child instanceof Mesh) found.push(child);
  });
  return found;
}

describe('createEffects', () => {
  it('plays a hit, its damage number, a death and its gold, and removes them once the gold text ends', () => {
    const scene = sceneWithContent();
    const effects = createEffects(scene);

    effects.handle([hit(1), killed(1)], UNTIMED);
    expect(scene.children.map((child) => child.name)).toEqual([
      '',
      '',
      'effect.hit',
      'effect.damageText',
      'effect.death',
      'effect.goldText',
    ]);
    effects.update(GOLD_TEXT_SECONDS);

    expect(scene.children).toHaveLength(2);
  });

  it('places effects at the event position and makes hit and death visibly different', () => {
    const scene = new Scene();
    const effects = createEffects(scene);

    effects.handle([hit(1, 4, 7), killed(2, 5, 1)], UNTIMED);
    const hitEffect = scene.getObjectByName('effect.hit');
    const deathEffect = scene.getObjectByName('effect.death');
    if (hitEffect === undefined || deathEffect === undefined) throw new Error('expected two effects');

    expect(hitEffect.position.x).toBe(4);
    expect(hitEffect.position.z).toBe(7);
    expect(deathEffect.position.x).toBe(5);
    expect(deathEffect.position.z).toBe(1);
    const materials = (object: Object3D): Set<unknown> => new Set(meshes(object).map((mesh) => mesh.material));
    expect(materials(hitEffect)).not.toEqual(materials(deathEffect));
  });

  it('plays a hit at its contact point and the bolt height there, also when the effect is reused', () => {
    const scene = new Scene();
    const effects = createEffects(scene);

    effects.handle([hit(1, 4.2, 7.3, 0.45)], UNTIMED);
    const first = scene.getObjectByName('effect.hit');
    expect(first?.position.toArray()).toEqual([4.2, 0.45, 7.3]);

    effects.update(1);
    effects.handle([hit(2, 1.5, 2.5, 0.71)], UNTIMED);
    const second = scene.getObjectByName('effect.hit');
    expect(second).toBe(first);
    expect(second?.position.toArray()).toEqual([1.5, 0.71, 2.5]);
  });

  it('keeps short effects running for part of their life, then ends them', () => {
    const scene = new Scene();
    const effects = createEffects(scene);

    effects.handle([killed(1, 2, 3, 0)], UNTIMED);
    effects.update(0.3);
    expect(scene.children).toHaveLength(1);
    effects.update(0.3);
    expect(scene.children).toHaveLength(0);
  });

  it('clear removes every running effect at once', () => {
    const scene = sceneWithContent();
    const effects = createEffects(scene);

    effects.handle([hit(1), hit(2), killed(3)], UNTIMED);
    effects.clear();

    expect(scene.children).toHaveLength(2);
  });

  it('reuses finished effect objects instead of building new ones', () => {
    const scene = new Scene();
    const effects = createEffects(scene);

    effects.handle([killed(1, 2, 3, 0)], UNTIMED);
    const first = scene.children[0];
    effects.update(1);
    effects.handle([killed(2, 2, 3, 0)], UNTIMED);

    expect(scene.children[0]).toBe(first);
  });

  it('caps concurrent effects under mass deaths by restarting the oldest', () => {
    const scene = new Scene();
    const effects = createEffects(scene);

    effects.handle(Array.from({ length: 500 }, (_, i) => killed(i)), UNTIMED);
    const running = scene.children.length;
    expect(running).toBeLessThan(100);
    effects.handle(Array.from({ length: 500 }, (_, i) => hit(i)), UNTIMED);
    expect(scene.children.length).toBeLessThan(running + 100);

    effects.update(GOLD_TEXT_SECONDS);
    expect(scene.children).toHaveLength(0);
  });
});

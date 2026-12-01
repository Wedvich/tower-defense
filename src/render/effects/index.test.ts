import { Mesh, Object3D, Scene } from 'three';
import { describe, expect, it } from 'vitest';
import type { GameEvent } from '../../sim/index.ts';
import { GOLD_TEXT_SECONDS } from './goldText.ts';
import { createEffects } from './index.ts';

const hit = (id: number, x = 2, y = 3, height = 0.6): GameEvent => ({ type: 'enemyHit', entity: id, x, y, height, damage: 1, tick: 10 });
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

    effects.handle([hit(1), killed(1)]);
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

    effects.handle([hit(1, 4.25, 7.5, 0.84), killed(2, 5, 1)]);
    const hitEffect = scene.getObjectByName('effect.hit');
    const deathEffect = scene.getObjectByName('effect.death');
    if (hitEffect === undefined || deathEffect === undefined) throw new Error('expected two effects');

    expect(hitEffect.position.toArray()).toEqual([4.25, 0.84, 7.5]);
    expect(deathEffect.position.x).toBe(5);
    expect(deathEffect.position.z).toBe(1);
    const materials = (object: Object3D): Set<unknown> => new Set(meshes(object).map((mesh) => mesh.material));
    expect(materials(hitEffect)).not.toEqual(materials(deathEffect));
  });

  it('uses the new contact position and height when a hit is recycled', () => {
    const scene = new Scene();
    const effects = createEffects(scene);
    effects.handle([hit(1)]);
    const first = scene.getObjectByName('effect.hit');
    effects.update(1);

    effects.handle([hit(2, 4, 5, 0.73)]);
    expect(scene.getObjectByName('effect.hit')).toBe(first);
    expect(first?.position.toArray()).toEqual([4, 0.73, 5]);
  });

  it('keeps short effects running for part of their life, then ends them', () => {
    const scene = new Scene();
    const effects = createEffects(scene);

    effects.handle([killed(1, 2, 3, 0)]);
    effects.update(0.3);
    expect(scene.children).toHaveLength(1);
    effects.update(0.3);
    expect(scene.children).toHaveLength(0);
  });

  it('clear removes every running effect at once', () => {
    const scene = sceneWithContent();
    const effects = createEffects(scene);

    effects.handle([hit(1), hit(2), killed(3)]);
    effects.clear();

    expect(scene.children).toHaveLength(2);
  });

  it('reuses finished effect objects instead of building new ones', () => {
    const scene = new Scene();
    const effects = createEffects(scene);

    effects.handle([killed(1, 2, 3, 0)]);
    const first = scene.children[0];
    effects.update(1);
    effects.handle([killed(2, 2, 3, 0)]);

    expect(scene.children[0]).toBe(first);
  });

  it('caps concurrent effects under mass deaths by restarting the oldest', () => {
    const scene = new Scene();
    const effects = createEffects(scene);

    effects.handle(Array.from({ length: 500 }, (_, i) => killed(i)));
    const running = scene.children.length;
    expect(running).toBeLessThan(100);
    effects.handle(Array.from({ length: 500 }, (_, i) => hit(i)));
    expect(scene.children.length).toBeLessThan(running + 100);

    effects.update(GOLD_TEXT_SECONDS);
    expect(scene.children).toHaveLength(0);
  });
});

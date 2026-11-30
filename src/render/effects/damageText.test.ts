import { Mesh, Scene, Vector3, type Object3D } from 'three';
import { describe, expect, it } from 'vitest';
import type { GameEvent } from '../../sim/index.ts';
import { createDamageText, DAMAGE_TEXT_HEIGHT, DAMAGE_TEXT_SECONDS, DIGITS } from './damageText.ts';
import { createEffects } from './index.ts';

const hit = (entity: number, tick: number, damage = 5): GameEvent => ({ type: 'enemyHit', entity, x: 4, y: 7, damage, tick });

/** The digits a damage text shows, left to right. */
function shown(text: Object3D): number[] {
  const digits: Mesh[] = [];
  text.traverse((child) => {
    if (child instanceof Mesh && child.name === 'digit' && child.visible) digits.push(child);
  });
  return digits.sort((a, b) => a.position.x - b.position.x).map((digit) => DIGITS.findIndex((d) => d.fill === digit.geometry));
}

function texts(scene: Scene): Object3D[] {
  return scene.children.filter((child) => child.name === 'effect.damageText');
}

function labelPosition(text: Object3D): Vector3 {
  const label = text.getObjectByName('label');
  if (label === undefined) throw new Error('no label');
  return label.getWorldPosition(new Vector3());
}

describe('effect.damageText', () => {
  it('an enemyHit with damage 5 starts one damage text showing 5, above the hit position', () => {
    const scene = new Scene();
    createEffects(scene).handle([hit(1, 10)]);

    const [text, ...rest] = texts(scene);
    if (text === undefined) throw new Error('expected a damage text');
    expect(rest).toHaveLength(0);
    expect(shown(text)).toEqual([5]);
    expect(text.position.toArray()).toEqual([4, DAMAGE_TEXT_HEIGHT, 7]);
  });

  it('shows multi-digit damage, rounded and clamped', () => {
    const text = createDamageText();
    text.start(0, 0, 1);
    text.show(127.4);
    expect(shown(text.object)).toEqual([1, 2, 7]);
    text.show(-3);
    expect(shown(text.object)).toEqual([0]);
    text.show(123456);
    expect(shown(text.object)).toEqual([9, 9, 9, 9]);
  });

  it('rises, then ends after its lifetime in game seconds', () => {
    const scene = new Scene();
    const effects = createEffects(scene);
    effects.handle([hit(1, 10)]);
    const [text] = texts(scene);
    if (text === undefined) throw new Error('expected a damage text');
    const startY = labelPosition(text).y;

    effects.update(DAMAGE_TEXT_SECONDS * 0.5);
    expect(labelPosition(text).y).toBeGreaterThan(startY);
    expect(texts(scene)).toHaveLength(1);
    effects.update(DAMAGE_TEXT_SECONDS * 0.5);
    expect(texts(scene)).toHaveLength(0);
  });

  it('does not move while paused (0 game seconds)', () => {
    const text = createDamageText();
    text.start(4, 7, 3);
    text.update(0.2);
    const before = labelPosition(text.object);

    expect(text.update(0)).toBe(true);
    expect(labelPosition(text.object)).toEqual(before);
  });

  it('offsets back-to-back hits on one enemy so their numbers do not sit on each other', () => {
    const a = createDamageText();
    const b = createDamageText();
    a.start(4, 7, 1 * 31 + 10);
    b.start(4, 7, 1 * 31 + 30);

    expect(labelPosition(a.object).distanceTo(labelPosition(b.object))).toBeGreaterThan(0.01);
  });

  it('caps concurrent damage texts and reuses them past the cap', () => {
    const scene = new Scene();
    const effects = createEffects(scene);

    effects.handle(Array.from({ length: 500 }, (_, i) => hit(i, i)));
    const running = texts(scene);
    expect(running.length).toBeLessThan(100);
    effects.handle(Array.from({ length: 500 }, (_, i) => hit(i, i + 500)));
    expect(texts(scene).every((text) => running.includes(text))).toBe(true);
  });
});

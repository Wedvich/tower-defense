import { Mesh, Scene, Vector3, type Object3D } from 'three';
import { describe, expect, it, vi } from 'vitest';
import type { GameEvent } from '../../sim/index.ts';
import { createModel } from '../models/index.ts';
import {
  createDamageText,
  DAMAGE_TEXT_ABOVE_BAR,
  DAMAGE_TEXT_COLOR,
  DAMAGE_TEXT_HEIGHT,
  DAMAGE_TEXT_SECONDS,
} from './damageText.ts';
import { createEffects } from './index.ts';
import { startEffects, UNTIMED } from './testing.ts';
import { labelMesh, labelText } from './readLabel.ts';
import { TEXT_RENDER_ORDER } from './worldText.ts';

const hit = (entity: number, tick: number, damage = 5, assetId = 'enemy.grunt'): GameEvent => ({
  type: 'enemyHit',
  entity,
  x: 4,
  y: 7,
  height: 0.6,
  assetId,
  damage,
  armourDamage: 0,
  tick,
});

function barAnchor(assetId: string): number {
  const anchor = createModel(assetId).getObjectByName('healthBarAnchor');
  if (anchor === undefined) throw new Error(`${assetId} has no healthBarAnchor`);
  return anchor.position.y;
}

/** The start height of the damage number one hit on `assetId` shows. */
function startHeight(assetId: string): number {
  const scene = new Scene();
  createEffects(scene).handle([hit(1, 10, 5, assetId)], UNTIMED);
  const [text] = texts(scene);
  if (text === undefined) throw new Error('expected a damage text');
  return text.position.y;
}

/** The digits a damage text shows, left to right. */
const shown = (text: Object3D): number[] => Array.from(labelText(text), Number);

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
    createEffects(scene).handle([hit(1, 10)], UNTIMED);

    const [text, ...rest] = texts(scene);
    if (text === undefined) throw new Error('expected a damage text');
    expect(rest).toHaveLength(0);
    expect(shown(text)).toEqual([5]);
    expect(text.position.x).toBe(4);
    expect(text.position.z).toBe(7);
  });

  it('starts one offset above the target health bar: the grunt as before, the brute higher with its taller bar', () => {
    const grunt = startHeight('enemy.grunt');
    const brute = startHeight('enemy.brute');

    expect(grunt).toBeCloseTo(barAnchor('enemy.grunt') + DAMAGE_TEXT_ABOVE_BAR);
    expect(brute).toBeCloseTo(barAnchor('enemy.brute') + DAMAGE_TEXT_ABOVE_BAR);
    // The grunt's number stays where QA signed it off; the brute's lifts by its taller bar.
    expect(grunt).toBeCloseTo(DAMAGE_TEXT_HEIGHT);
    expect(brute - grunt).toBeCloseTo(barAnchor('enemy.brute') - barAnchor('enemy.grunt'));
    expect(brute).toBeGreaterThan(grunt);
  });

  it('falls back to DAMAGE_TEXT_HEIGHT for a target without Renderable, an unknown id or a model without a bar anchor', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      expect(startHeight('')).toBe(DAMAGE_TEXT_HEIGHT);
      expect(startHeight('enemy.unknown')).toBe(DAMAGE_TEXT_HEIGHT);
      expect(createModel('tower.basic').getObjectByName('healthBarAnchor')).toBeUndefined();
      expect(startHeight('tower.basic')).toBe(DAMAGE_TEXT_HEIGHT);
      expect(warn).not.toHaveBeenCalled();
    } finally {
      warn.mockRestore();
    }
  });

  it('a pooled text reused for another enemy moves to that enemy bar', () => {
    const scene = new Scene();
    const effects = createEffects(scene);
    startEffects(effects, [hit(1, 10, 5, 'enemy.brute')]);
    effects.update(DAMAGE_TEXT_SECONDS);
    startEffects(effects, [hit(2, 20, 5, '')]);

    const [text, ...rest] = texts(scene);
    expect(rest).toHaveLength(0);
    expect(text?.position.y).toBe(DAMAGE_TEXT_HEIGHT);
  });

  it('draws one white label mesh over everything', () => {
    const text = createDamageText();
    text.show(55);
    const mesh = labelMesh(text.object);
    expect(mesh.material).toMatchObject({ depthTest: false, transparent: true });
    expect(mesh.renderOrder).toBe(TEXT_RENDER_ORDER);
    const color = mesh.geometry.getAttribute('color');
    // Quads: two outlines, then two fills.
    expect([color.getX(8), color.getY(8), color.getZ(8)]).toEqual([1, 1, 1]);
    expect(DAMAGE_TEXT_COLOR).toBe(0xffffff);
    let meshes = 0;
    text.object.traverse((child) => {
      if (child instanceof Mesh) meshes++;
    });
    expect(meshes).toBe(1);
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
    startEffects(effects, [hit(1, 10)]);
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

    startEffects(effects, Array.from({ length: 500 }, (_, i) => hit(i, i)));
    const running = texts(scene);
    expect(running.length).toBeLessThan(100);
    startEffects(effects, Array.from({ length: 500 }, (_, i) => hit(i, i + 500)));
    expect(texts(scene).every((text) => running.includes(text))).toBe(true);
  });
});

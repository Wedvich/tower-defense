import { Mesh, Scene, Vector3, type Object3D } from 'three';
import { describe, expect, it, vi } from 'vitest';
import type { GameEvent } from '../../sim/index.ts';
import { createModel } from '../models/index.ts';
import { PALETTE } from '../models/palette.ts';
import {
  createDamageText,
  DAMAGE_TEXT_ABOVE_BAR,
  DAMAGE_TEXT_ARMOUR_COLOR,
  DAMAGE_TEXT_COLOR,
  DAMAGE_TEXT_HEIGHT,
  DAMAGE_TEXT_SECONDS,
} from './damageText.ts';
import { createEffects } from './index.ts';
import { startEffects, UNTIMED } from './testing.ts';
import { labelMesh, labelText, readLabel } from './readLabel.ts';
import { TEXT_RENDER_ORDER } from './worldText.ts';

const hit = (entity: number, tick: number, damage = 5, assetId = 'enemy.grunt', armourDamage = 0): GameEvent => ({
  type: 'enemyHit',
  entity,
  x: 4,
  y: 7,
  height: 0.6,
  assetId,
  damage,
  armourDamage,
  corroded: false,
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

/** What a damage text shows, left to right. */
const shown = labelText;

/** Each shown glyph's fill tint, left to right. */
function tints(text: Object3D): number[] {
  return readLabel(labelMesh(text).geometry)
    .filter((quad) => quad.layer === 'fill')
    .map((quad) => quad.tint);
}

/** The one damage text a hit on a brute with `health` and `armour` damage starts, or undefined. */
function bruteText(health: number, armour: number): Object3D | undefined {
  const scene = new Scene();
  createEffects(scene).handle([hit(1, 10, health, 'enemy.brute', armour)], UNTIMED);
  const found = texts(scene);
  expect(found.length).toBeLessThanOrEqual(1);
  return found[0];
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
    createEffects(scene).handle([hit(1, 10)], UNTIMED);

    const [text, ...rest] = texts(scene);
    if (text === undefined) throw new Error('expected a damage text');
    expect(rest).toHaveLength(0);
    expect(shown(text)).toBe('5');
    expect(tints(text)).toEqual([DAMAGE_TEXT_COLOR]);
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

  it('shows multi-digit damage with one decimal when it is not whole, clamped', () => {
    const text = createDamageText();
    text.start(0, 0, 1);
    text.show(127.4);
    expect(shown(text.object)).toBe('127.4');
    text.show(5);
    expect(shown(text.object)).toBe('5');
    text.show(2.5);
    expect(shown(text.object)).toBe('2.5');
    text.show(123456);
    expect(shown(text.object)).toBe('9999');
  });

  it('shows armour damage alone, in steel, when a hit removed no health: no "0"', () => {
    const text = bruteText(0, 2.5);
    if (text === undefined) throw new Error('expected a damage text');
    expect(shown(text)).toBe('2.5');
    expect(tints(text)).toEqual([DAMAGE_TEXT_ARMOUR_COLOR, DAMAGE_TEXT_ARMOUR_COLOR, DAMAGE_TEXT_ARMOUR_COLOR]);
    expect(DAMAGE_TEXT_ARMOUR_COLOR).toBe(PALETTE.towerSteel);
    expect(DAMAGE_TEXT_ARMOUR_COLOR).not.toBe(DAMAGE_TEXT_COLOR);
  });

  it('shows the armour then the health of a hit that carries through into health, each in its colour', () => {
    const text = bruteText(1.5, 1);
    if (text === undefined) throw new Error('expected a damage text');
    expect(shown(text)).toBe('11.5');
    expect(tints(text)).toEqual([DAMAGE_TEXT_ARMOUR_COLOR, DAMAGE_TEXT_COLOR, DAMAGE_TEXT_COLOR, DAMAGE_TEXT_COLOR]);
    // Still one mesh: a carry hit costs one draw call, like any other.
    let meshes = 0;
    text.traverse((child) => {
      if (child instanceof Mesh) meshes++;
    });
    expect(meshes).toBe(1);
  });

  it('shows health alone once the armour is gone', () => {
    const text = bruteText(5, 0);
    expect(text === undefined ? '' : shown(text)).toBe('5');
    expect(text === undefined ? [] : tints(text)).toEqual([DAMAGE_TEXT_COLOR]);
  });

  it('starts no number for a hit that shows 0 on both, but still plays the hit', () => {
    for (const [health, armour] of [
      [0, 0],
      [0.04, 0],
      [0, 0.04],
    ] as const) {
      const scene = new Scene();
      createEffects(scene).handle([hit(1, 10, health, 'enemy.brute', armour)], UNTIMED);
      expect(texts(scene), `${String(health)} health, ${String(armour)} armour`).toHaveLength(0);
      expect(scene.children.some((child) => child.name === 'effect.hit')).toBe(true);
    }
  });

  it('hides a part that rounds to 0 and shows the other alone', () => {
    expect(shown(bruteText(0.04, 3) ?? createDamageText().object)).toBe('3');
    expect(shown(bruteText(3, 0.04) ?? createDamageText().object)).toBe('3');
    expect(tints(bruteText(3, 0.04) ?? createDamageText().object)).toEqual([DAMAGE_TEXT_COLOR]);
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

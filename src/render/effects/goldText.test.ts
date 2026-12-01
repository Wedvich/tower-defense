import { Box3, Matrix4, Mesh, Quaternion, Scene, Vector3, type Object3D } from 'three';
import { describe, expect, it } from 'vitest';
import type { GameEvent } from '../../sim/index.ts';
import { CAMERA_ROTATION } from '../camera.ts';
import { PALETTE } from '../models/palette.ts';
import { DAMAGE_TEXT_SECONDS, DIGITS } from './damageText.ts';
import { COIN, createGoldText, GOLD_TEXT_HEIGHT, GOLD_TEXT_SECONDS, PLUS } from './goldText.ts';
import { createEffects } from './index.ts';

const killed = (entity: number, tick: number, bounty = 2, x = 4, y = 7): GameEvent => ({
  type: 'enemyKilled',
  entity,
  x,
  y,
  bounty,
  tick,
});
const hit = (entity: number, tick: number, x = 4, y = 7): GameEvent => ({ type: 'enemyHit', entity, x, y, damage: 5, tick });

function named(scene: Scene, name: string): Object3D[] {
  return scene.children.filter((child) => child.name === name);
}

function fills(text: Object3D): Mesh[] {
  const found: Mesh[] = [];
  text.traverse((child) => {
    if (child instanceof Mesh && child.name !== '' && child.visible) found.push(child);
  });
  return found.sort((a, b) => a.position.x - b.position.x);
}

/** What a gold text shows, left to right: '+', digits, '¢' for the coin. */
function shown(text: Object3D): string {
  return fills(text)
    .map((mesh) => {
      if (mesh.geometry === PLUS.fill) return '+';
      if (mesh.geometry === COIN.fill) return '¢';
      return String(DIGITS.findIndex((digit) => digit.fill === mesh.geometry));
    })
    .join('');
}

const toView = new Matrix4().makeRotationFromQuaternion(new Quaternion().setFromEuler(CAMERA_ROTATION)).invert();

/** Screen-space rectangle (camera x right, y up) of every visible mesh in `object`, outline included. */
function screenRect(object: Object3D): Box3 {
  object.updateWorldMatrix(true, true);
  const rect = new Box3();
  object.traverseVisible((child) => {
    if (!(child instanceof Mesh)) return;
    child.geometry.computeBoundingBox();
    const box = child.geometry.boundingBox?.clone().applyMatrix4(new Matrix4().multiplyMatrices(toView, child.matrixWorld));
    if (box !== undefined) rect.union(box);
  });
  rect.min.z = 0;
  rect.max.z = 0;
  return rect;
}

describe('effect.goldText', () => {
  it('plays "+N" and a coin on an enemyKilled that paid a bounty, at the kill spot', () => {
    const scene = new Scene();
    createEffects(scene).handle([killed(1, 10, 8)]);

    const [text, ...rest] = named(scene, 'effect.goldText');
    if (text === undefined) throw new Error('expected a gold text');
    expect(rest).toHaveLength(0);
    expect(shown(text)).toBe('+8¢');
    expect(text.position.toArray()).toEqual([4, GOLD_TEXT_HEIGHT, 7]);
  });

  it('does not play on a kill that paid nothing', () => {
    const scene = new Scene();
    createEffects(scene).handle([killed(1, 10, 0)]);

    expect(named(scene, 'effect.goldText')).toHaveLength(0);
    expect(named(scene, 'effect.death')).toHaveLength(1);
  });

  it('shows multi-digit gold, rounded and clamped, with the row centred', () => {
    const text = createGoldText();
    text.start(0, 0, 1);
    text.show(127.4);
    expect(shown(text.object)).toBe('+127¢');
    text.show(123456);
    expect(shown(text.object)).toBe('+9999¢');
    text.show(2);
    expect(shown(text.object)).toBe('+2¢');
    const row = new Box3();
    for (const mesh of fills(text.object)) {
      mesh.geometry.computeBoundingBox();
      const box = mesh.geometry.boundingBox;
      if (box !== null) row.union(box.clone().translate(mesh.position));
    }
    expect(row.min.x + row.max.x).toBeCloseTo(0, 6);
  });

  it('draws "+" as a cross and the coin as a disc with a dark stamp, in gold', () => {
    const size = (geometry: Mesh['geometry']): number[] => {
      geometry.computeBoundingBox();
      return (geometry.boundingBox ?? new Box3()).getSize(new Vector3()).toArray().slice(0, 2);
    };
    // A glyph pixel is 0.067 tiles: the plus is 3 pixels square, the coin 5, as tall as a digit.
    expect(size(PLUS.fill).map((v) => Number(v.toFixed(3)))).toEqual([0.201, 0.201]);
    expect(size(COIN.fill).map((v) => Number(v.toFixed(3)))).toEqual([0.335, 0.335]);
    expect(size(COIN.accent).map((v) => Number(v.toFixed(3)))).toEqual([0.067, 0.201]);
    expect(PLUS.accent.getAttribute('position').count).toBe(0);

    const text = createGoldText();
    const colours = new Set<number>();
    text.object.traverse((child) => {
      if (child instanceof Mesh && 'color' in child.material) colours.add(child.material.color.getHex());
    });
    expect(colours).toEqual(new Set([PALETTE.gold, PALETTE.goldDark, PALETTE.healthFrame]));
  });

  it("never overlaps the killing hit's damage number while that is on screen", () => {
    for (let entity = 0; entity < 40; entity++) {
      const scene = new Scene();
      const effects = createEffects(scene);
      effects.handle([hit(entity, 300 + entity), killed(entity, 300 + entity)]);
      const [damage] = named(scene, 'effect.damageText');
      const [gold] = named(scene, 'effect.goldText');
      if (damage === undefined || gold === undefined) throw new Error('expected both texts');
      for (let frame = 0; frame < DAMAGE_TEXT_SECONDS * 60 - 1; frame++) {
        expect(screenRect(damage).intersectsBox(screenRect(gold)), `entity ${entity}, frame ${frame}`).toBe(false);
        effects.update(1 / 60);
      }
    }
  });

  it('rises higher than a damage number, lasts its lifetime in game seconds and freezes on pause', () => {
    const scene = new Scene();
    const effects = createEffects(scene);
    effects.handle([killed(1, 10)]);
    const [text] = named(scene, 'effect.goldText');
    const label = text?.getObjectByName('label');
    if (label === undefined) throw new Error('expected a gold text');
    const startY = label.getWorldPosition(new Vector3()).y;

    effects.update(GOLD_TEXT_SECONDS * 0.9);
    const y = label.getWorldPosition(new Vector3()).y;
    expect(y - startY).toBeGreaterThan(0.55);
    effects.update(0);
    expect(label.getWorldPosition(new Vector3()).y).toBe(y);
    expect(named(scene, 'effect.goldText')).toHaveLength(1);
    effects.update(GOLD_TEXT_SECONDS * 0.1);
    expect(named(scene, 'effect.goldText')).toHaveLength(0);
  });

  it('caps concurrent gold texts and reuses them past the cap', () => {
    const scene = new Scene();
    const effects = createEffects(scene);

    effects.handle(Array.from({ length: 500 }, (_, i) => killed(i, i)));
    const running = named(scene, 'effect.goldText');
    expect(running.length).toBeLessThan(100);
    effects.handle(Array.from({ length: 500 }, (_, i) => killed(i, i + 500)));
    expect(named(scene, 'effect.goldText').every((text) => running.includes(text))).toBe(true);
  });
});

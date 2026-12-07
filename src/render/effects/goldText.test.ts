import { Box3, Color, Matrix4, Mesh, Quaternion, Scene, Vector3, type Object3D } from 'three';
import { describe, expect, it } from 'vitest';
import type { GameEvent } from '../../sim/index.ts';
import { CAMERA_ROTATION } from '../camera.ts';
import { createModel } from '../models/index.ts';
import { PALETTE } from '../models/palette.ts';
import { DAMAGE_TEXT_SECONDS } from './damageText.ts';
import { createGoldText, GOLD_TEXT_HEIGHT, GOLD_TEXT_SECONDS } from './goldText.ts';
import { createEffects, MINE_GOLD_TEXT_HEIGHT } from './index.ts';
import { startEffects, UNTIMED } from './testing.ts';
import { labelMesh, labelText, readLabel } from './readLabel.ts';
import { ATLAS, QUAD_PAD } from './worldText.ts';

const killed = (entity: number, tick: number, bounty = 2, x = 4, y = 7): GameEvent => ({
  type: 'enemyKilled',
  entity,
  x,
  y,
  bounty,
  tick,
});
const produced = (entity: number, tick: number, amount = 1, x = 6.5, y = 2.5): GameEvent => ({
  type: 'resourceProduced',
  entity,
  resource: 'gold',
  amount,
  x,
  y,
  tick,
});
const hit = (entity: number, tick: number, x = 4, y = 7): GameEvent => ({ type: 'enemyHit', entity, x, y, height: 0.6, assetId: 'enemy.grunt', damage: 5, armourDamage: 0, corroded: false, tick });

function named(scene: Scene, name: string): Object3D[] {
  return scene.children.filter((child) => child.name === name);
}

/** What a gold text shows, left to right, the coin as '●'. */
const shown = labelText;

const toView = new Matrix4().makeRotationFromQuaternion(new Quaternion().setFromEuler(CAMERA_ROTATION)).invert();

/** Screen-space rectangle (camera x right, y up) of every quad the label draws, to the outline's edge. */
function screenRect(object: Object3D): Box3 {
  object.updateWorldMatrix(true, true);
  const mesh = labelMesh(object);
  const toScreen = new Matrix4().multiplyMatrices(toView, mesh.matrixWorld);
  const rect = new Box3();
  for (const quad of readLabel(mesh.geometry)) {
    rect.expandByPoint(new Vector3(quad.x0 + QUAD_PAD, quad.y0 + QUAD_PAD, 0).applyMatrix4(toScreen));
    rect.expandByPoint(new Vector3(quad.x1 - QUAD_PAD, quad.y1 - QUAD_PAD, 0).applyMatrix4(toScreen));
  }
  rect.min.z = 0;
  rect.max.z = 0;
  return rect;
}

describe('effect.goldText', () => {
  it('plays a coin and N on an enemyKilled that paid a bounty, at the kill spot', () => {
    const scene = new Scene();
    createEffects(scene).handle([killed(1, 10, 8)], UNTIMED);

    const [text, ...rest] = named(scene, 'effect.goldText');
    if (text === undefined) throw new Error('expected a gold text');
    expect(rest).toHaveLength(0);
    expect(shown(text)).toBe('●8');
    expect(text.position.toArray()).toEqual([4, GOLD_TEXT_HEIGHT, 7]);
  });

  it('does not play on a kill that paid nothing', () => {
    const scene = new Scene();
    createEffects(scene).handle([killed(1, 10, 0)], UNTIMED);

    expect(named(scene, 'effect.goldText')).toHaveLength(0);
    expect(named(scene, 'effect.death')).toHaveLength(1);
  });

  it('shows multi-digit gold, rounded and clamped, with the row centred', () => {
    const text = createGoldText();
    text.start(0, 0, 1);
    text.show(127.4);
    expect(shown(text.object)).toBe('●127');
    text.show(123456);
    expect(shown(text.object)).toBe('●9999');
    text.show(2);
    expect(shown(text.object)).toBe('●2');
    for (const gold of [2, 15, 127, 9999]) {
      text.show(gold);
      const row = readLabel(labelMesh(text.object).geometry).filter((quad) => quad.layer === 'fill');
      const first = row[0];
      const last = row.at(-1);
      const lastAdvance = ATLAS.glyphs.find((entry) => entry.id === last?.glyph)?.advance ?? NaN;
      expect(first?.glyph).toBe('coin');
      expect((first?.pen ?? NaN) + (last?.pen ?? NaN) + lastAdvance, String(gold)).toBeCloseTo(0, 6);
    }
  });

  it('draws the digits in PALETTE.gold, in one mesh with the painted coin', () => {
    const text = createGoldText();
    text.show(8);
    const mesh = labelMesh(text.object);
    const color = mesh.geometry.getAttribute('color');
    const gold = new Color(PALETTE.gold);
    // Quads: coin outline, 8 outline, coin fill, 8 fill.
    expect([color.getX(12), color.getY(12), color.getZ(12)].map((c) => Math.fround(c))).toEqual(
      [gold.r, gold.g, gold.b].map((c) => Math.fround(c)),
    );
    let meshes = 0;
    text.object.traverse((child) => {
      if (child instanceof Mesh) meshes++;
    });
    expect(meshes).toBe(1);
  });

  it("never overlaps the killing hit's damage number while that is on screen", () => {
    for (let entity = 0; entity < 40; entity++) {
      const scene = new Scene();
      const effects = createEffects(scene);
      startEffects(effects, [hit(entity, 300 + entity), killed(entity, 300 + entity)]);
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
    startEffects(effects, [killed(1, 10)]);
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

    startEffects(effects, Array.from({ length: 500 }, (_, i) => killed(i, i)));
    const running = named(scene, 'effect.goldText');
    expect(running.length).toBeLessThan(100);
    startEffects(effects, Array.from({ length: 500 }, (_, i) => killed(i, i + 500)));
    expect(named(scene, 'effect.goldText').every((text) => running.includes(text))).toBe(true);
  });

  describe('on a mine payout', () => {
    it('shows one coin and the amount above the mine that paid', () => {
      const scene = new Scene();
      createEffects(scene).handle([produced(9, 120, 1, 6.5, 2.5)], UNTIMED);

      const [text, ...rest] = named(scene, 'effect.goldText');
      if (text === undefined) throw new Error('expected a gold text');
      expect(rest).toHaveLength(0);
      expect(shown(text)).toBe('●1');
      expect(text.position.toArray()).toEqual([6.5, MINE_GOLD_TEXT_HEIGHT, 2.5]);
    });

    it('stays clear of the mine model on screen for its whole life', () => {
      const scene = new Scene();
      const effects = createEffects(scene);
      const mine = createModel('mine.gold');
      mine.position.set(6.5, 0, 2.5);
      mine.updateWorldMatrix(true, true);
      const mineRect = new Box3();
      mine.traverse((child) => {
        if (!(child instanceof Mesh)) return;
        const positions = child.geometry.getAttribute('position');
        const toScreen = new Matrix4().multiplyMatrices(toView, child.matrixWorld);
        for (let i = 0; i < positions.count; i++) {
          mineRect.expandByPoint(new Vector3().fromBufferAttribute(positions, i).applyMatrix4(toScreen));
        }
      });
      mineRect.min.z = 0;
      mineRect.max.z = 0;

      for (let entity = 0; entity < 20; entity++) {
        effects.clear();
        startEffects(effects, [produced(entity, 60 * entity)]);
        const [text] = named(scene, 'effect.goldText');
        if (text === undefined) throw new Error('expected a gold text');
        for (let frame = 0; frame < GOLD_TEXT_SECONDS * 60 - 1; frame++) {
          expect(screenRect(text).min.y, `entity ${entity}, frame ${frame}`).toBeGreaterThan(mineRect.max.y);
          effects.update(1 / 60);
        }
      }
    });

    it('rises and fades like a bounty, by game time', () => {
      const scene = new Scene();
      const effects = createEffects(scene);
      startEffects(effects, [produced(1, 10)]);
      const label = named(scene, 'effect.goldText')[0]?.getObjectByName('label');
      if (label === undefined) throw new Error('expected a gold text');
      const startY = label.getWorldPosition(new Vector3()).y;

      effects.update(GOLD_TEXT_SECONDS * 0.9);
      const y = label.getWorldPosition(new Vector3()).y;
      expect(y - startY).toBeGreaterThan(0.55);
      effects.update(0);
      expect(label.getWorldPosition(new Vector3()).y).toBe(y);
      effects.update(GOLD_TEXT_SECONDS * 0.1);
      expect(named(scene, 'effect.goldText')).toHaveLength(0);
    });

    it('does not play on a payout of nothing', () => {
      const scene = new Scene();
      createEffects(scene).handle([produced(1, 10, 0)], UNTIMED);

      expect(named(scene, 'effect.goldText')).toHaveLength(0);
    });

    it('shares the bounty cap, and a reused label drops back to kill height on a kill', () => {
      const scene = new Scene();
      const effects = createEffects(scene);

      startEffects(effects, Array.from({ length: 500 }, (_, i) => produced(i, i)));
      const running = named(scene, 'effect.goldText');
      expect(running.length).toBeLessThan(100);
      startEffects(effects, Array.from({ length: 500 }, (_, i) => killed(i, i + 500)));
      const after = named(scene, 'effect.goldText');
      expect(after.every((text) => running.includes(text))).toBe(true);
      expect(after.every((text) => text.position.y === GOLD_TEXT_HEIGHT)).toBe(true);
    });

    it('leaves no label behind after a restart', () => {
      const scene = new Scene();
      const effects = createEffects(scene);
      startEffects(effects, [produced(1, 10), produced(2, 10)]);

      effects.clear();

      expect(named(scene, 'effect.goldText')).toHaveLength(0);
    });
  });
});

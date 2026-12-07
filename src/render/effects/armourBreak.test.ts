import { Mesh, Scene, type BufferGeometry, type Object3D, type Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import type { GameEvent } from '../../sim/index.ts';
import { MATERIALS, PALETTE } from '../models/palette.ts';
import { ARMOUR_BREAK_HIGH, ARMOUR_BREAK_LOW, ARMOUR_BREAK_SECONDS, createArmourBreak } from './armourBreak.ts';
import { createDeath, DEATH_SECONDS } from './death.ts';
import type { Effect } from './effect.ts';
import { TOWARD_CAMERA } from './hit.ts';
import { createEffects } from './index.ts';
import { startEffects } from './testing.ts';

const FRAME = 1 / 60;

const broken = (entity: number, x = 2, y = 3): GameEvent => ({ type: 'armourBroken', entity, x, y, tick: 40 });

function started(seed = 7): Effect {
  const effect = createArmourBreak();
  effect.start(2, 3, seed);
  return effect;
}

function parts(effect: Effect, name: string): Object3D[] {
  return effect.object.children.filter((child) => child.name === name);
}

function triangles(geometry: BufferGeometry): number {
  return (geometry.index?.count ?? geometry.getAttribute('position').count) / 3;
}

/** The most the effect costs on any frame: a draw call per visible mesh (twice if it casts a shadow), and triangles. */
function peakCost(create: () => Effect, seconds: number): { drawCalls: number; triangles: number } {
  const effect = create();
  effect.start(2, 3, 7);
  const peak = { drawCalls: 0, triangles: 0 };
  for (let age = 0; age < seconds; age += FRAME) {
    let drawCalls = 0;
    let total = 0;
    effect.object.traverseVisible((child) => {
      if (!(child instanceof Mesh)) return;
      drawCalls += child.castShadow ? 2 : 1;
      total += triangles(child.geometry);
    });
    peak.drawCalls = Math.max(peak.drawCalls, drawCalls);
    peak.triangles = Math.max(peak.triangles, total);
    if (!effect.update(FRAME)) break;
  }
  return peak;
}

describe('effect.armourBreak', () => {
  it('plays one per armourBroken at the event position, whatever emptied the armour', () => {
    const scene = new Scene();
    startEffects(createEffects(scene), [broken(1), broken(2, 7.5, 1.5)]);

    expect(scene.children.map((child) => child.name)).toEqual(['effect.armourBreak', 'effect.armourBreak']);
    expect(scene.children[1]?.position.toArray()).toEqual([7.5, 0, 1.5]);
  });

  it('glints from the first frame, and the glint is gone long before the plates', () => {
    const effect = started();
    const [glint] = parts(effect, 'glint');
    if (glint === undefined) throw new Error('no glint');
    expect(glint.scale.x).toBeGreaterThan(0.15);

    effect.update(ARMOUR_BREAK_SECONDS * 0.4);
    expect(glint.scale.x).toBe(0);
    expect(effect.update(0)).toBe(true);
  });

  it.each([1, 7, 92, 4013])('peels steel plates off the belly and drops them to lie on the ground (seed %i)', (seed) => {
    const effect = started(seed);
    const plates = parts(effect, 'plate');
    expect(plates.length).toBeGreaterThanOrEqual(5);
    const starts = plates.map((plate) => plate.position.clone());
    for (const plate of plates) {
      expect(plate.position.y).toBeGreaterThanOrEqual(ARMOUR_BREAK_LOW);
      expect(plate.position.y).toBeLessThanOrEqual(ARMOUR_BREAK_HIGH);
      expect(plate instanceof Mesh && plate.material).toBe(MATERIALS.armourPlate);
    }

    for (let age = 0; age < ARMOUR_BREAK_SECONDS * 0.8; age += FRAME) effect.update(FRAME);

    // Mostly on the camera's side of the enemy, where the body doesn't hide them.
    const towardCamera = plates.reduce((sum, plate) => sum + plate.position.x * TOWARD_CAMERA.x + plate.position.z * TOWARD_CAMERA.z, 0);
    expect(towardCamera).toBeGreaterThan(0);
    const flat = (start: Vector3 | undefined): number => Math.hypot(start?.x ?? 0, start?.z ?? 0);
    for (const [i, plate] of plates.entries()) {
      // On the ground, lying flat, and fallen out from where it sat, but short: dropped, not thrown.
      expect(plate.position.y).toBeLessThan(0.03);
      expect(Math.abs(plate.rotation.z)).toBeCloseTo(Math.PI / 2, 5);
      const out = Math.hypot(plate.position.x, plate.position.z);
      expect(out).toBeGreaterThan(flat(starts[i]));
      expect(out).toBeLessThan(1.2);
    }
  });

  it('shrinks everything away and ends after its life', () => {
    const effect = started();
    expect(effect.update(ARMOUR_BREAK_SECONDS - FRAME)).toBe(true);
    for (const piece of [...parts(effect, 'plate'), ...parts(effect, 'slag')]) expect(piece.scale.x).toBeLessThan(0.1);
    expect(effect.update(FRAME)).toBe(false);
  });

  it("reads as metal, not as the enemy: steel and dark iron, none of effect.death's colours", () => {
    const own = new Set(started().object.children.flatMap((child) => (child instanceof Mesh ? [child.material] : [])));
    const death = createDeath();
    death.start(2, 3, 7);
    for (const child of death.object.children) if (child instanceof Mesh) expect(own.has(child.material)).toBe(false);
    expect(MATERIALS.armourPlate.color.getHex()).toBe(PALETTE.towerSteel);
  });

  it("stays within effect.death's draw calls and triangles on every frame", () => {
    const death = peakCost(createDeath, DEATH_SECONDS);
    const own = peakCost(createArmourBreak, ARMOUR_BREAK_SECONDS);

    expect(own.drawCalls).toBeLessThanOrEqual(death.drawCalls);
    expect(own.triangles).toBeLessThanOrEqual(death.triangles);
  });

  it('shares its geometry and materials across instances', () => {
    const shared = new Set<unknown>(Object.values(MATERIALS));
    const a = started().object.children;
    const b = started().object.children;
    for (const [i, child] of a.entries()) {
      const other = b[i];
      if (!(child instanceof Mesh) || !(other instanceof Mesh)) throw new Error('expected meshes');
      expect(shared.has(child.material)).toBe(true);
      expect(child.geometry).toBe(other.geometry);
    }
  });

  it('varies the pieces by seed but replays the same seed exactly', () => {
    const at = (seed: number): number[][] => {
      const effect = started(seed);
      effect.update(0.3);
      return effect.object.children.map((child) => child.position.toArray());
    };

    expect(at(7)).toEqual(at(7));
    expect(at(7)).not.toEqual(at(8));
  });
});

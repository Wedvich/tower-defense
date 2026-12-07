import { Box3, Mesh, type BufferGeometry, type Vector3, type Object3D } from 'three';
import { describe, expect, it } from 'vitest';
import { MATERIALS } from '../models/palette.ts';
import { createTowerTier2 } from '../models/tower.ts';
import { createDeath, DEATH_SECONDS } from './death.ts';
import type { Effect } from './effect.ts';
import { createUpgrade, UPGRADE_FLASH_HEIGHT, UPGRADE_RING_TOP, UPGRADE_SECONDS } from './upgrade.ts';

const FRAME = 1 / 60;
/** `tower.basic`'s column, at its foot: the ring must stay outside it while it climbs past. */
const COLUMN_RADIUS = 0.27;

function part(effect: Object3D, name: string): Object3D {
  const found = effect.getObjectByName(name);
  if (found === undefined) throw new Error(`no part ${name}`);
  return found;
}

function triangles(geometry: BufferGeometry): number {
  return (geometry.index?.count ?? geometry.getAttribute('position').count) / 3;
}

/** What the effect costs this frame: a draw call per visible mesh, twice if it casts a shadow, and its triangles. */
function cost(effect: Object3D): { drawCalls: number; triangles: number } {
  let drawCalls = 0;
  let total = 0;
  effect.traverseVisible((child) => {
    if (!(child instanceof Mesh)) return;
    drawCalls += child.castShadow ? 2 : 1;
    total += triangles(child.geometry);
  });
  return { drawCalls, triangles: total };
}

/** The most an effect costs on any frame of its life. */
function peakCost(create: () => Effect, seconds: number): { drawCalls: number; triangles: number } {
  const effect = create();
  effect.start(2, 3, 7);
  let peak = cost(effect.object);
  for (let age = 0; age < seconds; age += FRAME) {
    if (!effect.update(FRAME)) break;
    const now = cost(effect.object);
    peak = { drawCalls: Math.max(peak.drawCalls, now.drawCalls), triangles: Math.max(peak.triangles, now.triangles) };
  }
  return peak;
}

function started(): Effect {
  const effect = createUpgrade();
  effect.start(2, 3, 7);
  return effect;
}

describe('effect.upgrade', () => {
  // About 1 s (#634): seen at ×4, where it lasts ~0.25 s of real time, but over before the next shot or two.
  it('plays at the tower for about a second of game time: still going at 0.9 s, over by 1 s', () => {
    const effect = started();
    expect(effect.object.position.toArray()).toEqual([2, 0, 3]);

    expect(effect.update(0.9)).toBe(true);
    expect(effect.update(0.1 - FRAME / 2)).toBe(true);
    expect(effect.update(FRAME)).toBe(false);
  });

  it('flashes at the head from the first frame, and the flash is gone well before the ring ends', () => {
    const effect = started();
    const flash = part(effect.object, 'flash');
    expect(flash.position.y).toBe(UPGRADE_FLASH_HEIGHT);
    const first = flash.scale.x;
    expect(first).toBeGreaterThanOrEqual(0.3);

    effect.update(0.05);
    expect(flash.scale.x).toBeGreaterThan(first);
    effect.update(UPGRADE_SECONDS * 0.5);
    expect(flash.scale.x).toBe(0);
    expect(effect.update(0)).toBe(true);
  });

  it('raises the ring from the foot to the top, outside the column, and closes it to nothing at the end', () => {
    const effect = started();
    const ring = part(effect.object, 'ring');
    let height = ring.position.y;
    expect(height).toBeLessThan(0.1);
    expect(ring.scale.x).toBeGreaterThan(0.5);

    for (let age = FRAME; age < UPGRADE_SECONDS * 0.75; age += FRAME) {
      effect.update(FRAME);
      expect(ring.position.y).toBeGreaterThan(height);
      expect(ring.scale.x).toBeGreaterThan(COLUMN_RADIUS);
      height = ring.position.y;
    }

    const last = started();
    last.update(UPGRADE_SECONDS - FRAME);
    const lastRing = part(last.object, 'ring');
    expect(lastRing.position.y).toBeCloseTo(UPGRADE_RING_TOP, 1);
    expect(lastRing.scale.x).toBeLessThan(0.05);
  });

  it("rises clear of tower.basic.2's top while still open, so it frames the whole upgraded tower", () => {
    const top = new Box3().setFromObject(createTowerTier2()).max.y;
    expect(UPGRADE_RING_TOP).toBeGreaterThan(top + 0.2);

    const effect = started();
    const ring = part(effect.object, 'ring');
    let cleared = false;
    for (let age = 0; age < UPGRADE_SECONDS - FRAME; age += FRAME) {
      effect.update(FRAME);
      if (ring.position.y > top && ring.scale.x > 0.2) cleared = true;
    }
    expect(cleared).toBe(true);
  });

  it('sends the motes up, never down: nothing falls like debris', () => {
    const effect = started();
    const motes = effect.object.children.filter((child) => child.name === 'mote');
    expect(motes).toHaveLength(6);
    let heights = motes.map((mote) => mote.position.y);

    for (let age = FRAME; age < UPGRADE_SECONDS - FRAME; age += FRAME) {
      effect.update(FRAME);
      for (const [i, mote] of motes.entries()) expect(mote.position.y).toBeGreaterThanOrEqual(heights[i] ?? 0);
      heights = motes.map((mote) => mote.position.y);
    }
  });

  it("stays within effect.death's draw calls and triangles on every frame, and casts no shadow", () => {
    const death = peakCost(createDeath, DEATH_SECONDS);
    const upgrade = peakCost(createUpgrade, UPGRADE_SECONDS);

    expect(upgrade.drawCalls).toBeLessThanOrEqual(death.drawCalls);
    expect(upgrade.triangles).toBeLessThanOrEqual(death.triangles);
    started().object.traverse((child) => expect(child.castShadow).toBe(false));
  });

  it('shares its materials with the palette and its geometry across instances', () => {
    const shared = new Set<unknown>(Object.values(MATERIALS));
    const a = started().object;
    const b = started().object;
    const meshesA = a.children.filter((child) => child instanceof Mesh);
    const meshesB = b.children.filter((child) => child instanceof Mesh);

    expect(meshesA.length).toBeGreaterThan(0);
    for (const [i, mesh] of meshesA.entries()) {
      expect(shared.has(mesh.material)).toBe(true);
      expect(mesh.geometry).toBe(meshesB[i]?.geometry);
    }
  });

  it('varies the motes by seed but replays the same seed exactly', () => {
    const at = (seed: number): Vector3[] => {
      const effect = createUpgrade();
      effect.start(2, 3, seed);
      effect.update(0.3);
      return effect.object.children.filter((child) => child.name === 'mote').map((mote) => mote.position.clone());
    };

    expect(at(7)).toEqual(at(7));
    expect(at(7)).not.toEqual(at(8));
  });
});

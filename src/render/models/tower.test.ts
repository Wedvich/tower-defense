import { Mesh, Vector3, type Object3D } from 'three';
import { FinishPartsMaterial } from './merge.ts';
import { MATERIALS } from './palette.ts';
import { describe, expect, it } from 'vitest';
import { BARREL_LENGTH, BARREL_PIVOT_OFFSET, MUZZLE_HEIGHT } from '../../sim/index.ts';
import { createTower } from './tower.ts';

const DEG = Math.PI / 180;

function partsOf(tower: Object3D): { head: Object3D; barrel: Object3D } {
  const head = tower.getObjectByName('head');
  const barrel = head?.getObjectByName('barrel');
  if (head === undefined || barrel === undefined) throw new Error('tower.basic has no head/barrel');
  return { head, barrel };
}

/** The muzzle tip in tower space: the furthest point of the barrel along its own axis. */
function muzzleTip(barrel: Object3D): Vector3 {
  let reach = -Infinity;
  barrel.traverse((child) => {
    if (!(child instanceof Mesh)) return;
    child.geometry.computeBoundingBox();
    reach = Math.max(reach, child.geometry.boundingBox?.max.x ?? -Infinity);
  });
  return barrel.localToWorld(new Vector3(reach, 0, 0));
}

describe('tower.basic barrel', () => {
  it('is a child of head', () => {
    const tower = createTower();
    const { head, barrel } = partsOf(tower);
    expect(barrel.parent).toBe(head);
  });

  it.each([-10, 0, 7, 25, 30])('pitches %d° about a fixed pivot and puts the muzzle tip on the pitched axis', (degrees) => {
    const tower = createTower();
    const { barrel } = partsOf(tower);
    const pitch = degrees * DEG;

    barrel.rotation.z = pitch;
    tower.updateMatrixWorld(true);

    const pivot = barrel.getWorldPosition(new Vector3());
    expect(pivot.x).toBeCloseTo(BARREL_PIVOT_OFFSET, 9);
    expect(pivot.y).toBeCloseTo(MUZZLE_HEIGHT, 9);
    expect(pivot.z).toBeCloseTo(0, 9);

    const tip = muzzleTip(barrel);
    expect(tip.x).toBeCloseTo(BARREL_PIVOT_OFFSET + BARREL_LENGTH * Math.cos(pitch), 6);
    expect(tip.y).toBeCloseTo(MUZZLE_HEIGHT + BARREL_LENGTH * Math.sin(pitch), 6);
    expect(tip.z).toBeCloseTo(0, 6);
  });

  it('follows the head when it turns', () => {
    const tower = createTower();
    const { head, barrel } = partsOf(tower);
    head.rotation.y = Math.PI / 2;
    barrel.rotation.z = 20 * DEG;
    tower.updateMatrixWorld(true);

    const tip = muzzleTip(barrel);
    expect(tip.z).toBeCloseTo(-(BARREL_PIVOT_OFFSET + BARREL_LENGTH * Math.cos(20 * DEG)), 6);
    expect(tip.y).toBeCloseTo(MUZZLE_HEIGHT + BARREL_LENGTH * Math.sin(20 * DEG), 6);
  });
});

describe('tower.basic parts', () => {
  it('is one merged mesh per moving part: base, head and barrel, all casting shadows', () => {
    const tower = createTower();
    const meshes: Mesh[] = [];
    tower.traverse((child) => {
      if (child instanceof Mesh) meshes.push(child);
    });

    expect(meshes.map((mesh) => mesh.name)).toEqual(['base', 'head', 'barrel']);
    for (const mesh of meshes) {
      expect(mesh.castShadow).toBe(true);
      expect(mesh.material).toBeInstanceOf(FinishPartsMaterial);
      expect(mesh.geometry.hasAttribute('color')).toBe(true);
      expect(mesh.geometry.hasAttribute('finish')).toBe(true);
    }
    // Its own material, not the walkers': one shader program per material.
    expect(meshes[0]?.material).not.toBe(MATERIALS.flatParts);
  });
});

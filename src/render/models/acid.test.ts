import { Box3, Mesh, Vector3, type Object3D } from 'three';
import { describe, expect, it } from 'vitest';
import { createAcidTower, createAcidTowerTier2 } from './acid.ts';
import { createTower, createTowerTier2 } from './tower.ts';

const DEG = Math.PI / 180;

function mesh(tower: Object3D, name: 'base' | 'head' | 'barrel'): Mesh {
  const part = tower.getObjectByName(name);
  if (!(part instanceof Mesh)) throw new Error(`${tower.name} has no ${name} mesh`);
  return part;
}

/** The extent, in tower space, of `part`'s vertices whose height is within [`from`, `to`]. */
function extentBetween(tower: Object3D, name: 'base' | 'head', from: number, to: number): Vector3 {
  tower.updateMatrixWorld(true);
  const part = mesh(tower, name);
  const position = part.geometry.getAttribute('position');
  const box = new Box3();
  const vertex = new Vector3();
  for (let i = 0; i < position.count; i++) {
    vertex.fromBufferAttribute(position, i).applyMatrix4(part.matrixWorld);
    if (vertex.y >= from && vertex.y <= to) box.expandByPoint(vertex);
  }
  return box.getSize(new Vector3());
}

const height = (tower: Object3D): number => new Box3().setFromObject(tower).max.y;

describe('tower.acid against tower.basic', () => {
  it.each([
    ['tower.acid', createAcidTower],
    ['tower.acid.2', createAcidTowerTier2],
  ] as const)('%s keeps the head pivot and barrel pivot where tower.basic has them', (_, create) => {
    const [basic, acid] = [createTower(), create()];
    expect(mesh(acid, 'head').position.toArray()).toEqual(mesh(basic, 'head').position.toArray());
    expect(mesh(acid, 'barrel').position.toArray()).toEqual(mesh(basic, 'barrel').position.toArray());
  });

  it('is a broad vat where tower.basic is a slim column, and squatter', () => {
    // Mid-height on the base: the vat against the column.
    const [basic, acid] = [extentBetween(createTower(), 'base', 0.3, 0.6), extentBetween(createAcidTower(), 'base', 0.3, 0.6)];
    expect(acid.x).toBeGreaterThan(0.7);
    expect(acid.z).toBeGreaterThan(0.7);
    expect(acid.x).toBeGreaterThan(1.3 * basic.x);
    expect(height(createAcidTower())).toBeLessThan(height(createTower()));
  });
});

describe('tower.acid.2 against tower.acid', () => {
  it('keeps the nozzle: the same barrel geometry and pivot', () => {
    const [one, two] = [createAcidTower(), createAcidTowerTier2()];
    expect(mesh(two, 'barrel').geometry).toBe(mesh(one, 'barrel').geometry);
    expect(mesh(two, 'barrel').position.toArray()).toEqual(mesh(one, 'barrel').position.toArray());
    expect(mesh(two, 'head').position.toArray()).toEqual(mesh(one, 'head').position.toArray());
  });

  it('is taller, about as tall as tower.basic.2, and the extra height turns with the aim', () => {
    const tier2 = createAcidTowerTier2();
    expect(height(tier2)).toBeGreaterThan(height(createAcidTower()) + 0.3);
    expect(height(tier2)).toBeGreaterThan(height(createTowerTier2()) - 0.15);
    tier2.updateMatrixWorld(true);
    expect(new Box3().setFromObject(mesh(tier2, 'head')).max.y).toBeCloseTo(height(tier2), 9);
  });

  // Zoomed out a lone thin pipe vanishes (#632); the still on top must read broad whichever way the head aims.
  it.each([0, 45, 90])('has a top above tier 1 at least 0.5 tiles across, aimed %d°', (degrees) => {
    const tier2 = createAcidTowerTier2();
    mesh(tier2, 'head').rotation.y = degrees * DEG;
    const top = extentBetween(tier2, 'head', height(createAcidTower()), Infinity);
    expect(Math.hypot(top.x, top.z)).toBeGreaterThan(0.5);
  });
});

import { Box3, Color, Mesh, Raycaster, Vector3, type Object3D } from 'three';
import { describe, expect, it } from 'vitest';
import { createModel } from './index.ts';
import { PALETTE } from './palette.ts';

function model(id: string): Mesh {
  const object = createModel(id);
  if (!(object instanceof Mesh)) throw new Error(`${id} is not a single mesh`);
  return object;
}

function bounds(object: Object3D): Box3 {
  return new Box3().setFromObject(object);
}

/** Vertex colours are float32 copies of the palette's, so compare with a tolerance. */
function near(a: Color, b: Color): boolean {
  return Math.abs(a.r - b.r) + Math.abs(a.g - b.g) + Math.abs(a.b - b.b) < 1e-4;
}

describe('mine.gold', () => {
  it('stands upright on the ground, taller than the deposit and no taller than the tower', () => {
    const box = bounds(model('mine.gold'));

    expect(box.min.y).toBeCloseTo(0, 5);
    expect(box.max.y).toBeGreaterThan(bounds(model('deposit.gold')).max.y * 3);
    expect(box.max.y).toBeLessThanOrEqual(bounds(createModel('tower.basic')).max.y);
  });

  it('leaves gold ore showing around it when it stands on a deposit', () => {
    const mine = model('mine.gold');
    const deposit = model('deposit.gold');
    mine.updateMatrixWorld(true);
    const gold = new Color(PALETTE.gold);
    const position = deposit.geometry.getAttribute('position');
    const color = deposit.geometry.getAttribute('color');
    const raycaster = new Raycaster();
    const down = new Vector3(0, -1, 0);

    let ore = 0;
    let open = 0;
    for (let i = 0; i < position.count; i++) {
      const vertex = new Color().fromBufferAttribute(color, i);
      if (!near(vertex, gold) || position.getY(i) <= 0) continue;
      ore++;
      // Straight down from above the mine: open sky means the camera sees it past the mine's legs and housing.
      raycaster.set(new Vector3(position.getX(i), 2, position.getZ(i)), down);
      if (raycaster.intersectObject(mine).length === 0) open++;
    }

    expect(ore).toBeGreaterThan(0);
    expect(open / ore).toBeGreaterThan(0.4);
  });
});

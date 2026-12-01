import { BoxGeometry, type BufferGeometry, Color, Matrix4, OctahedronGeometry, PlaneGeometry } from 'three';
import { describe, expect, it, vi } from 'vitest';
import { FinishPartsMaterial, PartsMaterial, mergeParts } from './merge.ts';
import { FINISHES, PALETTE } from './palette.ts';

function triangles(geometry: BufferGeometry): number {
  return (geometry.index?.count ?? geometry.getAttribute('position').count) / 3;
}

describe('mergeParts', () => {
  it('merges placed parts with their palette colours per vertex', () => {
    const box = new BoxGeometry(1, 1, 1);
    const merged = mergeParts([
      { geometry: box, color: PALETTE.towerStone },
      { geometry: box, color: PALETTE.energy, matrix: new Matrix4().makeTranslation(2, 0, 0) },
    ]);
    const color = merged.getAttribute('color');
    const count = box.getAttribute('position').count;

    expect(triangles(merged)).toBe(2 * triangles(box));
    expect(new Color().fromBufferAttribute(color, 0).getHex()).toBe(PALETTE.towerStone);
    expect(new Color().fromBufferAttribute(color, count).getHex()).toBe(PALETTE.energy);
    expect(merged.getAttribute('position').getX(count)).toBeGreaterThan(1);
    // Sources are left untouched.
    expect(box.hasAttribute('color')).toBe(false);
  });

  it('merges indexed and non-indexed parts without losing triangles', () => {
    const box = new BoxGeometry(1, 1, 1);
    const gem = new OctahedronGeometry(0.5);
    expect(gem.index).toBeNull();

    const merged = mergeParts([
      { geometry: box, color: PALETTE.towerSteel },
      { geometry: gem, color: PALETTE.energy },
    ]);
    expect(triangles(merged)).toBe(triangles(box) + triangles(gem));
  });

  it('writes each part finish per vertex', () => {
    const box = new BoxGeometry(1, 1, 1);
    const merged = mergeParts([
      { geometry: box, color: PALETTE.towerSteel, finish: FINISHES.metal },
      { geometry: box, color: PALETTE.energy, finish: FINISHES.unlit },
    ]);
    const finish = merged.getAttribute('finish');
    const count = box.getAttribute('position').count;

    expect([finish.getX(0), finish.getY(0), finish.getZ(0)]).toEqual([expect.closeTo(0.55, 6), expect.closeTo(0.2, 6), 0]);
    expect(finish.getZ(count)).toBe(1);
  });

  it('refuses a finish on only some parts', () => {
    const box = new BoxGeometry(1, 1, 1);
    expect(() =>
      mergeParts([
        { geometry: box, color: PALETTE.towerSteel, finish: FINISHES.metal },
        { geometry: box, color: PALETTE.towerDark },
      ]),
    ).toThrow(/1 of 2 parts have a finish/);
  });

  it('throws a clear error when three cannot merge the parts', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const bare = new PlaneGeometry(1, 1).deleteAttribute('uv');
    expect(() =>
      mergeParts([
        { geometry: new PlaneGeometry(1, 1), color: PALETTE.healthFrame },
        { geometry: bare, color: PALETTE.healthTrack },
      ]),
    ).toThrow(/same attributes/);
    vi.restoreAllMocks();
  });
});

describe('PartsMaterial', () => {
  it('keeps its class and colour mix when cloned, as setLook does', () => {
    const source = new FinishPartsMaterial();
    source.colorMix = 0.7;
    const copy = source.clone();

    expect(copy).toBeInstanceOf(FinishPartsMaterial);
    expect(copy.colorMix).toBe(0.7);
    copy.colorMix = 0;
    expect(source.colorMix).toBe(0.7);
    expect(new PartsMaterial().colorMix).toBe(0);
  });
});

import { Box3, type BufferGeometry, MeshStandardMaterial, Triangle, Vector3 } from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createModel, instanced, MOUNTAIN_IDS, TERRAIN_LOOK } from './index.ts';
import { PALETTE } from './palette.ts';

const PROP_IDS = ['prop.tree', 'prop.rock', 'prop.tuft'] as const;
const ALL_IDS = [...PROP_IDS, ...MOUNTAIN_IDS];

function bounds(assetId: string): Box3 {
  const box = new Box3();
  for (const { geometry } of instanced(assetId)) {
    geometry.computeBoundingBox();
    if (geometry.boundingBox !== null) box.union(geometry.boundingBox);
  }
  return box;
}

function triangles(geometry: BufferGeometry): Triangle[] {
  const source = geometry.index === null ? geometry : geometry.toNonIndexed();
  const position = source.getAttribute('position');
  const out: Triangle[] = [];
  for (let i = 0; i < position.count; i += 3) {
    out.push(
      new Triangle(
        new Vector3().fromBufferAttribute(position, i),
        new Vector3().fromBufferAttribute(position, i + 1),
        new Vector3().fromBufferAttribute(position, i + 2),
      ),
    );
  }
  return out;
}

describe('instanced', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('registers every prop and three mountain variants, none a placeholder', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    expect(MOUNTAIN_IDS).toEqual(['terrain.mountain.0', 'terrain.mountain.1', 'terrain.mountain.2']);
    for (const id of ALL_IDS) {
      const parts = instanced(id);
      expect(parts.length, id).toBeGreaterThan(0);
      for (const { material } of parts) {
        expect(material instanceof MeshStandardMaterial && material.color.getHex(), id).not.toBe(0xff00ff);
      }
    }
    expect(warn).not.toHaveBeenCalled();
  });

  it('keeps each prop to at most two parts: a tree is a trunk and a canopy', () => {
    for (const id of ALL_IDS) expect(instanced(id).length, id).toBeLessThanOrEqual(2);
    expect(instanced('prop.tree').map((part) => part.name)).toEqual(['trunk', 'canopy']);
    expect(instanced('prop.rock')).toHaveLength(1);
    expect(instanced('prop.tuft')).toHaveLength(1);
    for (const id of MOUNTAIN_IDS) expect(instanced(id)).toHaveLength(1);
  });

  it('fits every prop in its tile, standing on the ground', () => {
    for (const id of ALL_IDS) {
      const box = bounds(id);
      expect(box.min.y, id).toBeCloseTo(0, 5);
      for (const value of [box.min.x, box.min.z, box.max.x, box.max.z]) {
        expect(Math.abs(value), id).toBeLessThanOrEqual(0.5 + 1e-6);
      }
    }
  });

  it('casts shadows from trees and mountains only, and lets every part receive them', () => {
    const casts = (id: string): boolean[] => instanced(id).map((part) => part.castShadow);

    expect(casts('prop.tree')).toEqual([true, true]);
    expect(casts('prop.rock')).toEqual([false]);
    expect(casts('prop.tuft')).toEqual([false]);
    for (const id of MOUNTAIN_IDS) expect(casts(id)).toEqual([true]);
    for (const id of ALL_IDS) expect(instanced(id).every((part) => part.receiveShadow), id).toBe(true);
  });

  it('keeps decoration low and trees under a tower, so neither hides units', () => {
    const tower = new Box3().setFromObject(createModel('tower.basic'));

    expect(bounds('prop.rock').max.y).toBeLessThan(0.2);
    expect(bounds('prop.tuft').max.y).toBeLessThan(0.3);
    expect(bounds('prop.tree').max.y).toBeLessThan(tower.max.y);
    expect(bounds('prop.tree').max.y).toBeGreaterThan(0.6);
  });

  it('builds mountains that fill their tile, stand about a tower tall, face up and tile with any neighbour', () => {
    const tower = new Box3().setFromObject(createModel('tower.basic'));
    const shapes = new Set<string>();

    for (const id of MOUNTAIN_IDS) {
      const [part] = instanced(id);
      if (part === undefined) throw new Error(`${id} has no parts`);
      const box = bounds(id);
      expect(box.min.x, id).toBeCloseTo(-0.5, 5);
      expect(box.max.x, id).toBeCloseTo(0.5, 5);
      expect(box.min.z, id).toBeCloseTo(-0.5, 5);
      expect(box.max.z, id).toBeCloseTo(0.5, 5);
      expect(box.max.y, id).toBeGreaterThan(tower.max.y * 0.9);

      const position = part.geometry.getAttribute('position');
      for (let i = 0; i < position.count; i++) {
        const onBorder = Math.abs(Math.abs(position.getX(i)) - 0.5) < 1e-6 || Math.abs(Math.abs(position.getZ(i)) - 0.5) < 1e-6;
        // The border is flat ground, so every variant meets every other without a gap.
        if (onBorder) expect(position.getY(i), id).toBe(0);
      }
      for (const triangle of triangles(part.geometry)) {
        expect(triangle.getNormal(new Vector3()).y, id).toBeGreaterThan(0);
      }
      expect(triangles(part.geometry).length, id).toBeLessThanOrEqual(100);
      shapes.add(box.max.y.toFixed(3));
    }
    expect(shapes.size).toBe(MOUNTAIN_IDS.length);
  });

  it('returns the magenta cube for unknown ids and warns once per id', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const [part] = instanced('prop.unknown');
    instanced('prop.unknown');

    expect(part?.material instanceof MeshStandardMaterial && part.material.color.getHex()).toBe(0xff00ff);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]?.[0]).toContain('prop.unknown');
  });
});

describe('TERRAIN_LOOK', () => {
  it('takes its colours from the palette, with a distinct ground per terrain kind and dirt', () => {
    const palette: readonly number[] = Object.values(PALETTE);
    const grounds = [...Object.values(TERRAIN_LOOK.ground), TERRAIN_LOOK.dirt];

    for (const color of [...grounds, TERRAIN_LOOK.grid.color]) expect(palette).toContain(color);
    expect(Object.keys(TERRAIN_LOOK.ground).sort()).toEqual(['forest', 'grass', 'mountain']);
    expect(new Set(grounds).size).toBe(grounds.length);
    expect(TERRAIN_LOOK.grid.opacity).toBeGreaterThan(0);
    expect(TERRAIN_LOOK.grid.opacity).toBeLessThan(0.5);
  });
});

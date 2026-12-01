import { BufferAttribute, Color, LineSegments, Mesh } from 'three';
import { describe, expect, it } from 'vitest';
import { createWorld, selectMap } from '../sim/index.ts';
import { createGround } from './ground.ts';
import { TERRAIN_LOOK } from './models/terrain.ts';

describe('createGround', () => {
  const map = selectMap(createWorld({ seed: 1 }));
  const ground = createGround(map);
  const tiles = ground.getObjectByName('ground.tiles');
  const grid = ground.getObjectByName('ground.grid');

  it('covers the whole map with one mesh of two triangles per tile, and a grid line on every tile edge', () => {
    if (!(tiles instanceof Mesh) || !(grid instanceof LineSegments)) throw new Error('missing ground parts');
    expect(tiles.geometry.getAttribute('position').count).toBe(map.width * map.height * 6);
    tiles.geometry.computeBoundingBox();
    const box = tiles.geometry.boundingBox;
    expect([box?.min.x, box?.min.z, box?.max.x, box?.max.z]).toEqual([0, 0, map.width, map.height]);
    // Two points per line: one line per column edge and per row edge.
    expect(grid.geometry.getAttribute('position').count).toBe(2 * (map.width + 1 + map.height + 1));
  });

  it('colours each tile by its terrain', () => {
    if (!(tiles instanceof Mesh)) throw new Error('missing ground tiles');
    const colors = tiles.geometry.getAttribute('color');
    if (!(colors instanceof BufferAttribute)) throw new Error('no colours');
    for (const kind of ['grass', 'forest', 'mountain'] as const) {
      const index = map.terrain.indexOf(kind);
      expect(index, `the map has no ${kind}`).not.toBe(-1);
      const expected = new Color(TERRAIN_LOOK.ground[kind]);
      // Tiles are written row-major, six vertices each.
      const vertex = index * 6;
      expect([colors.getX(vertex), colors.getY(vertex), colors.getZ(vertex)]).toEqual([expected.r, expected.g, expected.b].map(Math.fround));
    }
  });
});

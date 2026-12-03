import { BufferAttribute, Color, Group, InstancedMesh, Matrix4, Mesh, Vector3, type Object3D } from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createWorld, selectMap, type MapRegion, type MapView } from '../sim/index.ts';
import { createTerrain, placeProps, type Placement } from './chunks.ts';
import { instanced, MOUNTAIN_IDS, TERRAIN_LOOK } from './models/index.ts';
import { LONG_TEST_TIMEOUT_MS } from '../../tests/support/timeouts.ts';

const map = selectMap(createWorld({ seed: 1 }));

afterEach(() => {
  vi.restoreAllMocks();
});

function meshes(root: Object3D, name: string): Mesh[] {
  const found: Mesh[] = [];
  root.traverse((object) => {
    if (object.name === name && object instanceof Mesh) found.push(object);
  });
  return found;
}

function attribute(mesh: Mesh, name: string): BufferAttribute {
  const found = mesh.geometry.getAttribute(name);
  if (!(found instanceof BufferAttribute)) throw new Error(`no ${name} attribute`);
  return found;
}

function chunkOf(root: Object3D, index: number): Group {
  const chunk = root.getObjectByName(`terrain.region.${index}`);
  if (!(chunk instanceof Group)) throw new Error(`no chunk for region ${index}`);
  return chunk;
}

/** The tile a ground vertex's triangle belongs to: the centroid of its triangle, floored. */
function tileOfTriangle(positions: BufferAttribute, triangle: number): { x: number; y: number } {
  let x = 0;
  let y = 0;
  for (let k = 0; k < 3; k++) {
    x += positions.getX(triangle * 3 + k) / 3;
    y += positions.getZ(triangle * 3 + k) / 3;
  }
  return { x: Math.floor(x), y: Math.floor(y) };
}

function tilesWhere(view: MapView, test: (index: number) => boolean): number {
  return view.terrain.reduce((sum, _, index) => sum + (test(index) ? 1 : 0), 0);
}

function tileOf({ matrix }: Placement): { x: number; y: number; index: number } {
  const position = new Vector3().setFromMatrixPosition(matrix);
  const x = Math.floor(position.x);
  const y = Math.floor(position.z);
  return { x, y, index: y * map.width + x };
}

function inside(region: MapRegion, { x, y }: { x: number; y: number }): boolean {
  return x >= region.x && x < region.x + region.size && y >= region.y && y < region.y + region.size;
}

describe('createTerrain', () => {
  const terrain = createTerrain(map);

  it('builds one chunk per region, each with one ground mesh covering exactly its tiles', () => {
    expect(terrain.object.children).toHaveLength(map.regions.length);
    for (const [index, region] of map.regions.entries()) {
      const [ground, ...more] = meshes(chunkOf(terrain.object, index), 'terrain.ground');
      if (ground === undefined) throw new Error(`no ground in region ${index}`);
      expect(more).toHaveLength(0);
      expect(ground.receiveShadow).toBe(true);
      expect(attribute(ground, 'position').count).toBe(region.size * region.size * 6);
      ground.geometry.computeBoundingBox();
      const box = ground.geometry.boundingBox;
      expect([box?.min.x, box?.min.z, box?.max.x, box?.max.z]).toEqual([region.x, region.y, region.x + region.size, region.y + region.size]);
    }
  });

  it('colours lanes as dirt and other tiles by terrain, jittering grass, and turns the grid on only where buildable', () => {
    const grassLightness = new Set<number>();
    const base = new Color(TERRAIN_LOOK.ground.grass).getHSL({ h: 0, s: 0, l: 0 }).l;
    const seen = new Set<string>();
    for (const ground of meshes(terrain.object, 'terrain.ground')) {
      const positions = attribute(ground, 'position');
      const colors = attribute(ground, 'color');
      const buildable = attribute(ground, 'buildable');
      for (let triangle = 0; triangle < positions.count / 3; triangle++) {
        const { x, y } = tileOfTriangle(positions, triangle);
        const index = y * map.width + x;
        const vertex = triangle * 3;
        const color = new Color(colors.getX(vertex), colors.getY(vertex), colors.getZ(vertex));
        const kind = map.terrain[index];
        expect(buildable.getX(vertex), `grid on (${x}, ${y})`).toBe(map.buildable[index] === true ? 1 : 0);
        if (map.laneTile[index] === true) seen.add('dirt');
        if (map.laneTile[index] === true) expect(color.getHex()).toBe(new Color(TERRAIN_LOOK.dirt).getHex());
        else if (kind === 'grass') {
          const lightness = color.getHSL({ h: 0, s: 0, l: 0 }).l;
          expect(Math.abs(lightness / base - 1)).toBeLessThanOrEqual(TERRAIN_LOOK.grassJitter + 1e-3);
          grassLightness.add(Math.round(lightness * 1e4));
        } else if (kind !== undefined) {
          seen.add(kind);
          expect(color.getHex()).toBe(new Color(TERRAIN_LOOK.ground[kind]).getHex());
        }
      }
    }
    expect([...seen].sort()).toEqual(['dirt', 'forest', 'mountain']);
    expect(grassLightness.size).toBeGreaterThan(10);
  });

  it('merges each region’s props into at most one shadow-casting and one non-casting mesh, with no instancing', () => {
    terrain.object.traverse((object) => {
      expect(object, object.name).not.toBeInstanceOf(InstancedMesh);
    });
    for (const [index, region] of map.regions.entries()) {
      const chunk = chunkOf(terrain.object, index);
      const casters = meshes(chunk, 'terrain.casters');
      const decor = meshes(chunk, 'terrain.decor');
      // Every region on this map has forest or mountain, and grass or forest for decor.
      expect(casters, `region ${index}`).toHaveLength(1);
      expect(decor, `region ${index}`).toHaveLength(1);
      expect(chunk.children).toHaveLength(3);
      for (const mesh of casters) expect([mesh.castShadow, mesh.receiveShadow]).toEqual([true, true]);
      for (const mesh of decor) expect([mesh.castShadow, mesh.receiveShadow]).toEqual([false, true]);

      // Every placed part's vertices end up in the mesh for its flags.
      const expected = { casters: 0, decor: 0 };
      for (const { assetId } of placeProps(map, region)) {
        for (const part of instanced(assetId)) expected[part.castShadow ? 'casters' : 'decor'] += part.geometry.getAttribute('position').count;
      }
      const counted = (list: Mesh[]): number => list.reduce((sum, mesh) => sum + attribute(mesh, 'position').count, 0);
      expect({ casters: counted(casters), decor: counted(decor) }).toEqual(expected);
      for (const mesh of [...casters, ...decor]) expect(mesh.geometry.boundingSphere, mesh.name).not.toBeNull();
    }
  });

  it('builds the same terrain every time, whatever Math.random returns', () => {
    // Three calls Math.random for object ids, so prove the terrain doesn't depend on it instead of that it's never called.
    vi.spyOn(Math, 'random').mockReturnValue(0.999);
    const again = createTerrain(map);
    const snapshot = (root: Object3D): unknown[] => {
      const out: unknown[] = [];
      root.traverse((object) => {
        if (object instanceof Mesh) out.push(object.name, [...attribute(object, 'position').array], [...attribute(object, 'color').array]);
      });
      return out;
    };
    expect(snapshot(again.object)).toEqual(snapshot(terrain.object));
    again.dispose();
  }, LONG_TEST_TIMEOUT_MS);

  it('frees only buffers it owns on dispose, never the artist’s shared parts', () => {
    const own = createTerrain(map);
    const disposed: string[] = [];
    own.object.traverse((object) => {
      if (object instanceof Mesh) object.geometry.addEventListener('dispose', () => disposed.push(object.name));
    });
    for (const assetId of ['prop.tree', 'prop.rock', 'prop.tuft', ...MOUNTAIN_IDS]) {
      for (const part of instanced(assetId)) {
        part.geometry.addEventListener('dispose', () => disposed.push(`shared ${assetId}.${part.name}`));
        part.material.addEventListener('dispose', () => disposed.push(`shared material of ${assetId}`));
      }
    }
    own.dispose();
    expect(disposed.filter((name) => name.startsWith('shared'))).toEqual([]);
    expect(disposed.filter((name) => name === 'terrain.ground')).toHaveLength(map.regions.length);
    expect(disposed.filter((name) => name === 'terrain.casters')).toHaveLength(map.regions.length);
  });
});

describe('placeProps', () => {
  const placements = map.regions.map((region) => placeProps(map, region));

  it('puts one mountain variant on each mountain tile and 2–4 trees on each forest tile', () => {
    const all = placements.flat();
    const mountains = all.filter(({ assetId }) => MOUNTAIN_IDS.includes(assetId));
    expect(mountains).toHaveLength(tilesWhere(map, (i) => map.terrain[i] === 'mountain'));
    expect(new Set(mountains.map(({ assetId }) => assetId)).size).toBe(MOUNTAIN_IDS.length);
    for (const mountain of mountains) expect(map.terrain[tileOf(mountain).index]).toBe('mountain');

    const treesPerTile = new Map<number, number>();
    for (const tree of all.filter(({ assetId }) => assetId === 'prop.tree')) {
      const { index } = tileOf(tree);
      expect(map.terrain[index]).toBe('forest');
      treesPerTile.set(index, (treesPerTile.get(index) ?? 0) + 1);
    }
    expect(treesPerTile.size).toBe(tilesWhere(map, (i) => map.terrain[i] === 'forest' && map.laneTile[i] !== true));
    for (const count of treesPerTile.values()) {
      expect(count).toBeGreaterThanOrEqual(2);
      expect(count).toBeLessThanOrEqual(4);
    }
  });

  it('keeps every prop inside its own region, off lanes, with rocks and tufts only on grass and forest', () => {
    for (const [index, region] of map.regions.entries()) {
      for (const placement of placements[index] ?? []) {
        const tile = tileOf(placement);
        expect(inside(region, tile), `${placement.assetId} at (${tile.x}, ${tile.y}) outside region ${index}`).toBe(true);
        expect(map.laneTile[tile.index], `${placement.assetId} on a lane`).toBe(false);
        if (placement.assetId === 'prop.rock' || placement.assetId === 'prop.tuft') {
          expect(['grass', 'forest']).toContain(map.terrain[tile.index]);
        }
      }
    }
    const all = placements.flat().map(({ assetId }) => assetId);
    expect(all).toContain('prop.rock');
    expect(all).toContain('prop.tuft');
  });

  it('stands every prop on the ground, upright', () => {
    const up = new Vector3();
    for (const { matrix } of placements.flat()) {
      expect(new Vector3().setFromMatrixPosition(matrix).y).toBe(0);
      up.set(0, 1, 0).transformDirection(new Matrix4().extractRotation(matrix));
      expect(up.y).toBeCloseTo(1);
    }
  });
});

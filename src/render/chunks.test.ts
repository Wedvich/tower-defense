import { BufferAttribute, Color, Group, InstancedMesh, Matrix4, Mesh, Vector3, type Object3D } from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createWorld, selectMap, type MapView } from '../sim/index.ts';
import { createTerrain } from './chunks.ts';
import { instanced, TERRAIN_LOOK } from './models/index.ts';

const map = selectMap(createWorld({ seed: 1 }));

afterEach(() => {
  vi.restoreAllMocks();
});

const isMesh = (object: Object3D): object is Mesh => object instanceof Mesh;
const isInstanced = (object: Object3D): object is InstancedMesh => object instanceof InstancedMesh;

function meshes<T extends Object3D>(root: Object3D, name: string, is: (object: Object3D) => object is T): T[] {
  const found: T[] = [];
  root.traverse((object) => {
    if (object.name === name && is(object)) found.push(object);
  });
  return found;
}

function attribute(mesh: Mesh, name: string): BufferAttribute {
  const found = mesh.geometry.getAttribute(name);
  if (!(found instanceof BufferAttribute)) throw new Error(`no ${name} attribute`);
  return found;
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

function countTiles(view: MapView, test: (index: number) => boolean): number {
  return view.terrain.reduce((sum, _, index) => sum + (test(index) ? 1 : 0), 0);
}

describe('createTerrain', () => {
  const terrain = createTerrain(map);

  it('builds one chunk per region, each with one ground mesh covering exactly its tiles', () => {
    expect(terrain.object.children).toHaveLength(map.regions.length);
    for (const [index, region] of map.regions.entries()) {
      const chunk = terrain.object.getObjectByName(`terrain.region.${index}`);
      if (!(chunk instanceof Group)) throw new Error(`no chunk for region ${index}`);
      const [ground, ...more] = meshes(chunk, 'terrain.ground', isMesh);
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
    for (const ground of meshes(terrain.object, 'terrain.ground', isMesh)) {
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

  it('merges each region’s mountains into one shadow-casting mesh, and adds none to a region without any', () => {
    const tilesPerVariant = instanced('terrain.mountain.0')[0]?.geometry.getAttribute('position').count ?? 0;
    let total = 0;
    for (const [index, region] of map.regions.entries()) {
      const chunk = terrain.object.getObjectByName(`terrain.region.${index}`);
      if (chunk === undefined) throw new Error(`no chunk for region ${index}`);
      const found = meshes(chunk, 'terrain.mountain', isMesh);
      const inRegion = countTiles(map, (i) => {
        const x = i % map.width;
        const y = Math.floor(i / map.width);
        const inside = x >= region.x && x < region.x + region.size && y >= region.y && y < region.y + region.size;
        return inside && map.terrain[i] === 'mountain';
      });
      expect(found).toHaveLength(inRegion === 0 ? 0 : 1);
      for (const mesh of found) {
        expect(mesh.castShadow).toBe(true);
        expect(attribute(mesh, 'position').count).toBe(inRegion * tilesPerVariant);
        total += inRegion;
      }
    }
    expect(total).toBe(countTiles(map, (i) => map.terrain[i] === 'mountain'));
  });

  it('plants 2–4 trees per forest tile and keeps props off lanes, mountains and region edges they don’t belong to', () => {
    const forest = countTiles(map, (i) => map.terrain[i] === 'forest' && map.laneTile[i] !== true);
    const trunks = meshes(terrain.object, 'prop.tree.trunk', isInstanced);
    const canopies = meshes(terrain.object, 'prop.tree.canopy', isInstanced);
    const trees = trunks.reduce((sum, mesh) => sum + mesh.count, 0);
    expect(trees).toBeGreaterThanOrEqual(2 * forest);
    expect(trees).toBeLessThanOrEqual(4 * forest);
    expect(canopies.map((mesh) => mesh.count)).toEqual(trunks.map((mesh) => mesh.count));

    const matrix = new Matrix4();
    const position = new Vector3();
    for (const [index, region] of map.regions.entries()) {
      const chunk = terrain.object.getObjectByName(`terrain.region.${index}`);
      if (chunk === undefined) throw new Error(`no chunk for region ${index}`);
      for (const name of ['prop.tree.trunk', 'prop.rock.rock', 'prop.tuft.tuft']) {
        for (const mesh of meshes(chunk, name, isInstanced)) {
          for (let i = 0; i < mesh.count; i++) {
            mesh.getMatrixAt(i, matrix);
            position.setFromMatrixPosition(matrix);
            const tile = { x: Math.floor(position.x), y: Math.floor(position.z) };
            const tileIndex = tile.y * map.width + tile.x;
            expect(tile.x - region.x, `${name} outside region ${index}`).toBeGreaterThanOrEqual(0);
            expect(tile.x - region.x).toBeLessThan(region.size);
            expect(tile.y - region.y).toBeGreaterThanOrEqual(0);
            expect(tile.y - region.y).toBeLessThan(region.size);
            expect(map.laneTile[tileIndex], `${name} on a lane at (${tile.x}, ${tile.y})`).toBe(false);
            expect(map.terrain[tileIndex]).not.toBe('mountain');
            if (name === 'prop.tree.trunk') expect(map.terrain[tileIndex]).toBe('forest');
          }
        }
      }
    }
    expect(meshes(terrain.object, 'prop.rock.rock', isInstanced).length).toBeGreaterThan(0);
    expect(meshes(terrain.object, 'prop.tuft.tuft', isInstanced).length).toBeGreaterThan(0);
  });

  it('sets each instanced mesh’s bounding sphere from its instances, so it culls', () => {
    const matrix = new Matrix4();
    const position = new Vector3();
    terrain.object.traverse((object) => {
      if (!(object instanceof InstancedMesh)) return;
      const sphere = object.boundingSphere;
      if (sphere === null) throw new Error(`${object.name} has no bounding sphere`);
      for (let i = 0; i < object.count; i++) {
        object.getMatrixAt(i, matrix);
        expect(sphere.containsPoint(position.setFromMatrixPosition(matrix)), object.name).toBe(true);
      }
    });
  });

  it('builds the same terrain every time, whatever Math.random returns', () => {
    // Three calls Math.random for object ids, so prove the terrain doesn't depend on it instead of that it's never called.
    vi.spyOn(Math, 'random').mockReturnValue(0.999);
    const again = createTerrain(map);
    const snapshot = (root: Object3D): unknown[] => {
      const out: unknown[] = [];
      root.traverse((object) => {
        if (object instanceof InstancedMesh) out.push(object.name, [...object.instanceMatrix.array]);
        else if (object instanceof Mesh) out.push(object.name, [...attribute(object, 'position').array], [...attribute(object, 'color').array]);
      });
      return out;
    };
    expect(snapshot(again.object)).toEqual(snapshot(terrain.object));
    again.dispose();
  });

  it('frees its own buffers on dispose and leaves the artist’s shared parts alone', () => {
    const own = createTerrain(map);
    const [ground] = meshes(own.object, 'terrain.ground', isMesh);
    const [mountain] = meshes(own.object, 'terrain.mountain', isMesh);
    const [trunk] = meshes(own.object, 'prop.tree.trunk', isInstanced);
    if (ground === undefined || mountain === undefined || trunk === undefined) throw new Error('missing terrain parts');
    const disposed: string[] = [];
    ground.geometry.addEventListener('dispose', () => disposed.push('ground'));
    mountain.geometry.addEventListener('dispose', () => disposed.push('mountain'));
    trunk.addEventListener('dispose', () => disposed.push('trunk'));
    trunk.geometry.addEventListener('dispose', () => disposed.push('shared geometry'));
    const material = trunk.material;
    if (Array.isArray(material)) throw new Error('trunk has several materials');
    material.addEventListener('dispose', () => disposed.push('shared material'));
    own.dispose();
    expect(disposed.sort()).toEqual(['ground', 'mountain', 'trunk']);
  });
});

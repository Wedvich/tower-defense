import { BoxGeometry, BufferAttribute, BufferGeometry, type Material, Matrix4, MeshBasicMaterial, MeshStandardMaterial, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import type { InstancedPart } from './models/index.ts';
import { mergeStatic } from './staticMerge.ts';

/** One non-indexed triangle with position, normal and colour but no uv, like a mountain tile. */
function triangle(): BufferGeometry {
  return new BufferGeometry()
    .setAttribute('position', new BufferAttribute(new Float32Array([0, 0, 0, 1, 0, 0, 0, 0, 1]), 3))
    .setAttribute('normal', new BufferAttribute(new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0]), 3))
    .setAttribute('color', new BufferAttribute(new Float32Array([1, 0, 0, 1, 0, 0, 1, 0, 0]), 3));
}

/** An indexed box with position, normal, uv and colour, like a tree part. */
function box(): BufferGeometry {
  const geometry = new BoxGeometry(1, 1, 1);
  const count = geometry.getAttribute('position').count;
  return geometry.setAttribute('color', new BufferAttribute(new Float32Array(count * 3).fill(0.5), 3));
}

const material = new MeshStandardMaterial();
const part = (name: string, geometry: BufferGeometry, castShadow: boolean, receiveShadow = true, partMaterial: Material = material): InstancedPart => ({
  name,
  geometry,
  material: partMaterial,
  castShadow,
  receiveShadow,
});

describe('mergeStatic', () => {
  it('makes one mesh per material and shadow flags, honouring each part’s flags', () => {
    const other = new MeshBasicMaterial();
    const at = new Matrix4();
    const meshes = mergeStatic(
      [
        { part: part('mountain', triangle(), true), matrix: at },
        { part: part('canopy', box(), true), matrix: at },
        { part: part('tuft', box(), false), matrix: at },
        { part: part('rock', triangle(), false), matrix: at },
        { part: part('glow', triangle(), false, true, other), matrix: at },
        { part: part('stone', triangle(), false, false), matrix: at },
      ],
      'test',
    );
    expect(meshes.map((mesh) => [mesh.name, mesh.material === material, mesh.castShadow, mesh.receiveShadow])).toEqual([
      ['test.casters', true, true, true],
      ['test.decor', true, false, true],
      ['test.decor', false, false, true],
      ['test.decor', true, false, false],
    ]);
  });

  it('merges indexed and non-indexed parts into one indexed mesh with only the attributes they share', () => {
    const tri = triangle();
    const cube = box();
    const [mesh, ...rest] = mergeStatic(
      [
        { part: part('a', tri, true), matrix: new Matrix4() },
        { part: part('b', cube, true), matrix: new Matrix4() },
        { part: part('a', tri, true), matrix: new Matrix4().makeTranslation(5, 0, 0) },
      ],
      'test',
    );
    if (mesh === undefined) throw new Error('no mesh');
    expect(rest).toHaveLength(0);
    const { geometry } = mesh;
    expect(Object.keys(geometry.attributes).sort()).toEqual(['color', 'normal', 'position']);
    const cubeVertices = cube.getAttribute('position').count;
    expect(geometry.getAttribute('position').count).toBe(3 + cubeVertices + 3);
    expect(geometry.index?.count).toBe(3 + (cube.index?.count ?? 0) + 3);
    // Indices of each part point at its own vertices: the cube's start after the first triangle.
    expect(geometry.index?.getX(3)).toBe(3 + (cube.index?.getX(0) ?? 0));
    expect(geometry.index?.getX(geometry.index.count - 1)).toBe(3 + cubeVertices + 2);
  });

  it('moves positions and turns normals by each placement, and copies other attributes as they are', () => {
    // Tip the triangle onto its side (+y normal → +x), double it, and move it to (10, 0, 20).
    const matrix = new Matrix4()
      .makeTranslation(10, 0, 20)
      .multiply(new Matrix4().makeRotationZ(-Math.PI / 2))
      .multiply(new Matrix4().makeScale(2, 2, 2));
    const [mesh] = mergeStatic([{ part: part('a', triangle(), true), matrix }], 'test');
    if (mesh === undefined) throw new Error('no mesh');
    const position = mesh.geometry.getAttribute('position');
    const normal = mesh.geometry.getAttribute('normal');
    const color = mesh.geometry.getAttribute('color');
    expect(new Vector3().fromBufferAttribute(position, 0).toArray()).toEqual([10, 0, 20]);
    const second = new Vector3().fromBufferAttribute(position, 1);
    expect([second.x, second.y, second.z].map((v) => Math.round(v * 1e6) / 1e6)).toEqual([10, -2, 20]);
    const turned = new Vector3().fromBufferAttribute(normal, 0);
    expect(turned.x).toBeCloseTo(1);
    expect(turned.length()).toBeCloseTo(1);
    expect([color.getX(2), color.getY(2), color.getZ(2)]).toEqual([1, 0, 0]);
  });

  it('bounds each mesh around all its placements, and owns its buffers', () => {
    const tri = triangle();
    const [mesh] = mergeStatic(
      [
        { part: part('a', tri, true), matrix: new Matrix4() },
        { part: part('a', tri, true), matrix: new Matrix4().makeTranslation(40, 0, 0) },
      ],
      'test',
    );
    if (mesh === undefined) throw new Error('no mesh');
    const sphere = mesh.geometry.boundingSphere;
    expect(sphere?.containsPoint(new Vector3(0.2, 0, 0.2))).toBe(true);
    expect(sphere?.containsPoint(new Vector3(40.8, 0, 0.1))).toBe(true);
    expect(mesh.geometry.getAttribute('position').array).not.toBe(tri.getAttribute('position').array);
  });
});

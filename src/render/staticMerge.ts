import { BufferAttribute, BufferGeometry, type Material, Matrix3, type Matrix4, Mesh, Vector3 } from 'three';
import type { InstancedPart } from './models/index.ts';

/** One copy of an artist's part, placed in the scene by `matrix`. */
export interface PartPlacement {
  readonly part: InstancedPart;
  readonly matrix: Matrix4;
}

/**
 * Bakes every placement into static meshes, one per material and shadow flags, so each part's `castShadow` and
 * `receiveShadow` hold as the artist set them. Parts in one mesh may differ in indexing and attributes: the output is
 * indexed (non-indexed parts get a sequential index, adding no vertices) and keeps only the attributes every part in
 * that mesh has, at the same item size. `position` is transformed by each matrix and `normal` by its normal matrix;
 * every other attribute is copied as is. The output owns all its buffers, never sharing the artist's, so disposing it
 * is safe.
 */
export function mergeStatic(placements: readonly PartPlacement[], name: string): Mesh[] {
  const groups = new Map<string, { material: Material; castShadow: boolean; receiveShadow: boolean; items: PartPlacement[] }>();
  for (const placement of placements) {
    const { material, castShadow, receiveShadow } = placement.part;
    const key = `${material.uuid}|${castShadow}|${receiveShadow}`;
    const group = groups.get(key) ?? { material, castShadow, receiveShadow, items: [] };
    group.items.push(placement);
    groups.set(key, group);
  }
  return [...groups.values()].map(({ material, castShadow, receiveShadow, items }) => {
    const mesh = new Mesh(bake(items), material);
    mesh.name = castShadow ? `${name}.casters` : `${name}.decor`;
    mesh.castShadow = castShadow;
    mesh.receiveShadow = receiveShadow;
    return mesh;
  });
}

/** Attribute names, with item size, that every geometry has. */
function sharedAttributes(geometries: readonly BufferGeometry[]): Map<string, number> {
  const [first, ...rest] = geometries;
  const shared = new Map<string, number>();
  if (first === undefined) return shared;
  for (const [attributeName, attribute] of Object.entries(first.attributes)) {
    const size = attribute.itemSize;
    if (rest.every((geometry) => geometry.attributes[attributeName]?.itemSize === size)) shared.set(attributeName, size);
  }
  return shared;
}

function bake(items: readonly PartPlacement[]): BufferGeometry {
  const unique = [...new Set(items.map(({ part }) => part.geometry))];
  const attributes = sharedAttributes(unique);
  if (!attributes.has('position')) throw new Error('mergeStatic: every part needs a position attribute');

  let vertexCount = 0;
  let indexCount = 0;
  for (const { part } of items) {
    const count = part.geometry.getAttribute('position').count;
    vertexCount += count;
    indexCount += part.geometry.index?.count ?? count;
  }
  const arrays = new Map([...attributes].map(([attributeName, size]) => [attributeName, new Float32Array(vertexCount * size)]));
  const index = vertexCount > 0xffff ? new Uint32Array(indexCount) : new Uint16Array(indexCount);

  const vector = new Vector3();
  const normalMatrix = new Matrix3();
  let vertexBase = 0;
  let indexBase = 0;
  for (const { part, matrix } of items) {
    const { geometry } = part;
    const count = geometry.getAttribute('position').count;
    normalMatrix.getNormalMatrix(matrix);
    for (const [attributeName, size] of attributes) {
      const source = geometry.getAttribute(attributeName);
      const target = arrays.get(attributeName);
      if (target === undefined) continue;
      for (let i = 0; i < count; i++) {
        const offset = (vertexBase + i) * size;
        if (attributeName === 'position') {
          vector.fromBufferAttribute(source, i).applyMatrix4(matrix).toArray(target, offset);
        } else if (attributeName === 'normal') {
          vector.fromBufferAttribute(source, i).applyMatrix3(normalMatrix).normalize().toArray(target, offset);
        } else {
          for (let k = 0; k < size; k++) target[offset + k] = source.getComponent(i, k);
        }
      }
    }
    const sourceIndex = geometry.index;
    if (sourceIndex === null) {
      for (let i = 0; i < count; i++) index[indexBase + i] = vertexBase + i;
      indexBase += count;
    } else {
      for (let i = 0; i < sourceIndex.count; i++) index[indexBase + i] = vertexBase + sourceIndex.getX(i);
      indexBase += sourceIndex.count;
    }
    vertexBase += count;
  }

  const geometry = new BufferGeometry();
  for (const [attributeName, size] of attributes) {
    const array = arrays.get(attributeName);
    if (array !== undefined) geometry.setAttribute(attributeName, new BufferAttribute(array, size));
  }
  geometry.setIndex(new BufferAttribute(index, 1));
  geometry.computeBoundingSphere();
  return geometry;
}

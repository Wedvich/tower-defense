import { BufferAttribute, Color, InstancedBufferAttribute, Mesh, type Object3D } from 'three';
import { describe, expect, it } from 'vitest';
import { INSTANCE_TINT, STATUS_TINT, createModel, instanced, setStatusTint, writeInstanceTint, type StatusTint } from './index.ts';
import { PartsMaterial } from './merge.ts';

const ENEMIES = ['enemy.grunt', 'enemy.brute'] as const;
const ROWS: readonly (readonly [string, StatusTint])[] = Object.entries(STATUS_TINT);

type Tint = readonly [number, number, number, number];

/**
 * What a `PartsMaterial` draws for a vertex colour before lighting, with an `INSTANCE_TINT` value: the shader's two
 * lines, `mix( vColor.rgb, diffuse, colorMix )` then `mix( diffuseColor.rgb, vInstanceTint.yzw, vInstanceTint.x )`.
 * instanced.test.ts pins those lines in the compiled source.
 */
function drawn(vertex: Color, material: PartsMaterial, [amount, r, g, b]: Tint = [0, 0, 0, 0]): Color {
  return vertex.clone().lerp(material.color, material.colorMix).lerp(new Color(r, g, b), amount);
}

function partsMaterialOf(mesh: Mesh): PartsMaterial {
  const { material } = mesh;
  if (!(material instanceof PartsMaterial)) throw new Error(`expected a PartsMaterial on ${mesh.name}`);
  return material;
}

function instancedMaterial(assetId: string): PartsMaterial {
  const [body] = instanced(assetId);
  if (body === undefined || !(body.material instanceof PartsMaterial)) throw new Error(`no instanced body for ${assetId}`);
  return body.material;
}

function bodyOf(model: Object3D): Mesh {
  if (!(model instanceof Mesh)) throw new Error('expected the model to be one mesh');
  return model;
}

/** Every distinct vertex colour on the model, as the shader's linear `vColor` reads it. */
function vertexColours(model: Object3D): Color[] {
  const colours = bodyOf(model).geometry.getAttribute('color');
  const seen = new Map<string, Color>();
  for (let i = 0; i < colours.count; i++) {
    const colour = new Color(colours.getX(i), colours.getY(i), colours.getZ(i));
    seen.set(colour.getHexString(), colour);
  }
  return [...seen.values()];
}

function slot(attribute: BufferAttribute, index: number): Tint {
  return [attribute.getX(index), attribute.getY(index), attribute.getZ(index), attribute.getW(index)];
}

function tintAttribute(count: number): InstancedBufferAttribute {
  return new InstancedBufferAttribute(new Float32Array(count * 4), 4);
}

function expectSameColor(actual: Color, expected: Color): void {
  expect(actual.r).toBeCloseTo(expected.r, 5);
  expect(actual.g).toBeCloseTo(expected.g, 5);
  expect(actual.b).toBeCloseTo(expected.b, 5);
}

describe('INSTANCE_TINT', () => {
  it('is the attribute name plumbing puts beside INSTANCE_FADE', () => {
    expect(INSTANCE_TINT).toBe('instanceTint');
  });

  describe.each(ENEMIES)('%s', (assetId) => {
    it.each(ROWS)('draws the %s row the colour setStatusTint gives its model', (_, row) => {
      const model = createModel(assetId);
      const vertices = vertexColours(model);
      setStatusTint(model, row);
      const objectMaterial = partsMaterialOf(bodyOf(model));
      const attribute = tintAttribute(3);
      writeInstanceTint(attribute, 2, row);

      expect(vertices.length).toBeGreaterThan(1);
      for (const vertex of vertices) {
        expectSameColor(drawn(vertex, instancedMaterial(assetId), slot(attribute, 2)), drawn(vertex, objectMaterial));
      }
    });

    it('draws a slot never written exactly as untinted, from a fresh buffer or with no attribute at all', () => {
      const material = instancedMaterial(assetId);
      const fresh = tintAttribute(4);
      writeInstanceTint(fresh, 1, STATUS_TINT.corroded);
      // WebGL's value for an attribute the mesh doesn't carry.
      const missing: Tint = [0, 0, 0, 1];

      for (const vertex of vertexColours(createModel(assetId))) {
        const untinted = drawn(vertex, material);
        expect(drawn(vertex, material, slot(fresh, 0)).equals(untinted)).toBe(true);
        expect(drawn(vertex, material, slot(fresh, 3)).equals(untinted)).toBe(true);
        expect(drawn(vertex, material, missing).equals(untinted)).toBe(true);
      }
    });
  });

  it('writes null and amount 0 as untinted, clearing a tinted slot', () => {
    const attribute = tintAttribute(2);
    writeInstanceTint(attribute, 0, STATUS_TINT.corroded);
    writeInstanceTint(attribute, 1, STATUS_TINT.corroded);
    expect(slot(attribute, 0)[0]).toBeCloseTo(STATUS_TINT.corroded.amount, 6);

    writeInstanceTint(attribute, 0, null);
    writeInstanceTint(attribute, 1, { color: STATUS_TINT.corroded.color, amount: 0 });
    expect(slot(attribute, 0)).toEqual([0, 0, 0, 0]);
    expect(slot(attribute, 1)).toEqual([0, 0, 0, 0]);
  });

  it('writes the row\'s colour in linear light, as setStatusTint mixes it', () => {
    const attribute = tintAttribute(1);
    writeInstanceTint(attribute, 0, STATUS_TINT.corroded);
    const [, r, g, b] = slot(attribute, 0);
    expect(new Color(r, g, b).getHex()).toBe(STATUS_TINT.corroded.color);
  });

  it('rejects an attribute that is not a vec4', () => {
    expect(() => writeInstanceTint(new BufferAttribute(new Float32Array(3), 3), 0, null)).toThrow(/item size 4/);
  });
});

import {
  type BufferGeometry,
  Color,
  Float32BufferAttribute,
  type Matrix4,
  MeshStandardMaterial,
  type WebGLProgramParametersWithUniforms,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/**
 * The part of three's `onBeforeCompile` parameters that this folder's shader patches read and write, so tests can run
 * a patch on three's `ShaderLib` source without a renderer.
 */
export type ShaderSource = Pick<WebGLProgramParametersWithUniforms, 'vertexShader' | 'fragmentShader' | 'uniforms'>;

/** How a part's surface takes light. `unlit` parts show their colour as is, in sun and shadow (a glowing core). */
export interface Finish {
  readonly roughness: number;
  readonly metalness: number;
  readonly unlit?: boolean;
}

export interface Part {
  readonly geometry: BufferGeometry;
  /** Palette colour (`PALETTE`), written into the merged geometry's `color` attribute. */
  readonly color: number;
  /** Placement of this part in the model; the source geometry is left untouched. */
  readonly matrix?: Matrix4;
  /**
   * Written into a `finish` attribute for `FinishPartsMaterial`, so parts of one mesh keep their own roughness,
   * metalness and lighting. Give every part a finish or none.
   */
  readonly finish?: Finish;
}

/**
 * Merges parts into one geometry with vertex colours, so a model that used one mesh per part costs one draw call.
 * Vertices keep part order: part `i`'s vertices follow those of parts `0..i-1`. When indexed and non-indexed parts
 * are mixed, the indexed ones are de-indexed first, which changes their vertex counts but not their triangles.
 */
export function mergeParts(parts: readonly Part[]): BufferGeometry {
  const withFinish = parts.filter((part) => part.finish !== undefined).length;
  if (withFinish !== 0 && withFinish !== parts.length) {
    throw new Error(`mergeParts: ${withFinish} of ${parts.length} parts have a finish; give every part one or none`);
  }
  const anyNonIndexed = parts.some((part) => part.geometry.index === null);
  const color = new Color();
  const geometries = parts.map((part) => {
    let geometry = part.geometry.clone();
    if (anyNonIndexed && geometry.index !== null) geometry = geometry.toNonIndexed();
    if (part.matrix !== undefined) geometry.applyMatrix4(part.matrix);
    const count = geometry.getAttribute('position').count;
    color.setHex(part.color);
    geometry.setAttribute('color', new Float32BufferAttribute(fill(count, color.toArray()), 3));
    if (part.finish !== undefined) {
      const { roughness, metalness, unlit = false } = part.finish;
      geometry.setAttribute('finish', new Float32BufferAttribute(fill(count, [roughness, metalness, unlit ? 1 : 0]), 3));
    }
    return geometry;
  });
  const merged = mergeGeometries(geometries);
  // Typed as BufferGeometry, but three returns null (after a console.error) when parts carry different attributes.
  const result: BufferGeometry | null = merged;
  if (result === null) {
    throw new Error('mergeParts: three could not merge the parts; every part needs the same attributes');
  }
  return result;
}

function fill(count: number, value: readonly number[]): Float32Array {
  const out = new Float32Array(count * value.length);
  for (let i = 0; i < count; i++) out.set(value, i * value.length);
  return out;
}

/**
 * Standard material for `mergeParts` geometry: white base colour times the vertex colours. Emissive is tinted by the
 * colour each part draws too (its vertex colour, mixed by `colorMix`), so the hover lift (`looks.ts`) makes each part
 * glow in its own colour, as it did when parts had their own materials, and a status-tinted part glow in its tint. A subclass, not an instance `onBeforeCompile`, because `setLook` clones materials and `clone()`
 * keeps the class but not instance functions.
 *
 * `colorMix` lerps the vertex colours toward `color`, so a ghost look tints every part like it tinted each part's own
 * material (`color.lerp(tint, amount)`), instead of multiplying dark parts to black.
 */
export class PartsMaterial extends MeshStandardMaterial {
  private readonly colorMixUniform = { value: 0 };

  constructor(parameters?: { readonly roughness?: number; readonly metalness?: number }) {
    super({ ...parameters, color: 0xffffff, flatShading: true, vertexColors: true });
  }

  /** How far the vertex colours lerp toward `color`: 0 (default) draws vertex colours as they are, ignoring `color`. */
  get colorMix(): number {
    return this.colorMixUniform.value;
  }

  set colorMix(value: number) {
    this.colorMixUniform.value = value;
  }

  override copy(source: PartsMaterial): this {
    super.copy(source);
    this.colorMix = source.colorMix;
    return this;
  }

  override onBeforeCompile(shader: ShaderSource): void {
    shader.uniforms.colorMix = this.colorMixUniform;
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float colorMix;')
      .replace(
        '#include <color_fragment>',
        'diffuseColor.rgb = mix( vColor.rgb, diffuse, colorMix );',
      )
      .replace(
        '#include <emissivemap_fragment>',
        '#include <emissivemap_fragment>\n\ttotalEmissiveRadiance *= mix( vColor.rgb, diffuse, colorMix );',
      );
  }
}

/**
 * `PartsMaterial` that takes roughness, metalness and lighting per vertex from `mergeParts`' `finish` attribute, for
 * models whose parts had different materials (stone, steel and an unlit core on one tower). Geometry needs a finish on
 * every part.
 */
export class FinishPartsMaterial extends PartsMaterial {
  override onBeforeCompile(shader: ShaderSource): void {
    super.onBeforeCompile(shader);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 finish;\nvarying vec3 vFinish;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n\tvFinish = finish;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vFinish;')
      .replace(
        '#include <metalnessmap_fragment>',
        '#include <metalnessmap_fragment>\n\troughnessFactor = vFinish.x;\n\tmetalnessFactor = vFinish.y;',
      )
      .replace(
        '#include <opaque_fragment>',
        'outgoingLight = mix( outgoingLight, diffuseColor.rgb + totalEmissiveRadiance, vFinish.z );\n#include <opaque_fragment>',
      );
  }
}

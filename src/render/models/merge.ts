import {
  type BufferGeometry,
  Color,
  Float32BufferAttribute,
  type Matrix4,
  MeshStandardMaterial,
  type WebGLProgramParametersWithUniforms,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export interface Part {
  readonly geometry: BufferGeometry;
  /** Palette colour (`PALETTE`), written into the merged geometry's `color` attribute. */
  readonly color: number;
  /** Placement of this part in the model; the source geometry is left untouched. */
  readonly matrix?: Matrix4;
}

/**
 * Merges parts into one geometry with vertex colours, so a model that used one mesh per part costs one draw call.
 * Vertices keep part order: part `i`'s vertices follow those of parts `0..i-1`.
 */
export function mergeParts(parts: readonly Part[]): BufferGeometry {
  const color = new Color();
  return mergeGeometries(
    parts.map((part) => {
      const geometry = part.geometry.clone();
      if (part.matrix !== undefined) geometry.applyMatrix4(part.matrix);
      color.setHex(part.color);
      const count = geometry.getAttribute('position').count;
      const colors = new Float32Array(count * 3);
      for (let i = 0; i < count; i++) color.toArray(colors, i * 3);
      geometry.setAttribute('color', new Float32BufferAttribute(colors, 3));
      return geometry;
    }),
  );
}

/**
 * Standard material for `mergeParts` geometry: white base colour times the vertex colours. Emissive is tinted by the
 * vertex colour too, so the hover lift (`looks.ts`) makes each part glow in its own colour, as it did when parts had
 * their own materials. A subclass, not an instance `onBeforeCompile`, because `setLook` clones materials and `clone()`
 * keeps the class but not instance functions.
 */
export class PartsMaterial extends MeshStandardMaterial {
  constructor(parameters?: { readonly roughness?: number; readonly metalness?: number }) {
    super({ ...parameters, color: 0xffffff, flatShading: true, vertexColors: true });
  }

  override onBeforeCompile(shader: WebGLProgramParametersWithUniforms): void {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <emissivemap_fragment>',
      '#include <emissivemap_fragment>\n\ttotalEmissiveRadiance *= vColor.rgb;',
    );
  }
}

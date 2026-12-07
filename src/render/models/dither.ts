import { MeshBasicMaterial, MeshDepthMaterial } from 'three';
import { INSTANCE_FADE } from './fade.ts';
import { INSTANCE_TINT } from './tint.ts';
import { PartsMaterial, type ShaderSource } from './merge.ts';

/**
 * Discards a screen-space 4×4 ordered-dither pattern of fragments below the per-instance `INSTANCE_FADE`: at 0 every
 * fragment, at 1 none, at 0.5 every other one in a checker. Ordered (Bayer) rather than noise, so a fading enemy shows
 * an even screen that doesn't crawl as it walks, and per physical pixel so it reads as translucency, not a pattern.
 * The mesh must carry the attribute: without it WebGL reads 0 and the part never draws.
 */
export function addDither(shader: ShaderSource): void {
  shader.vertexShader = patch(
    patch(shader.vertexShader, '#include <common>', `#include <common>\nattribute float ${INSTANCE_FADE};\nvarying float vInstanceFade;`),
    '#include <begin_vertex>',
    `#include <begin_vertex>\n\tvInstanceFade = ${INSTANCE_FADE};`,
  );
  shader.fragmentShader = patch(
    patch(shader.fragmentShader, '#include <common>', `#include <common>\nvarying float vInstanceFade;\n${BAYER}`),
    'void main() {',
    'void main() {\n\tif ( ditherThreshold( gl_FragCoord.xy ) >= vInstanceFade ) discard;',
  );
}

/**
 * Mixes a `PartsMaterial`'s drawn colour towards the per-instance `INSTANCE_TINT` colour by its amount, after the
 * vertex-colour mix and before lighting, in linear light: the same mix `setStatusTint` bakes into a model's copies.
 * Emissive is left scaled by the untinted colour: instanced parts never carry a look, so theirs is always black.
 */
export function addTint(shader: ShaderSource): void {
  shader.vertexShader = patch(
    patch(shader.vertexShader, '#include <common>', `#include <common>\nattribute vec4 ${INSTANCE_TINT};\nvarying vec4 vInstanceTint;`),
    '#include <begin_vertex>',
    `#include <begin_vertex>\n\tvInstanceTint = ${INSTANCE_TINT};`,
  );
  shader.fragmentShader = patch(
    patch(shader.fragmentShader, '#include <common>', '#include <common>\nvarying vec4 vInstanceTint;'),
    '#include <alphamap_fragment>',
    'diffuseColor.rgb = mix( diffuseColor.rgb, vInstanceTint.yzw, vInstanceTint.x );\n\t#include <alphamap_fragment>',
  );
}

const BAYER = `const float DITHER_BAYER[16] = float[16]( 0.0, 8.0, 2.0, 10.0, 12.0, 4.0, 14.0, 6.0, 3.0, 11.0, 1.0, 9.0, 15.0, 7.0, 13.0, 5.0 );
float ditherThreshold( vec2 fragCoord ) {
\tivec2 cell = ivec2( mod( fragCoord, 4.0 ) );
\treturn ( DITHER_BAYER[ cell.x + cell.y * 4 ] + 0.5 ) / 16.0;
}`;

/** Inserts at `anchor`, and fails loudly if three's shader no longer has it, rather than drawing undithered or untinted. */
function patch(source: string, anchor: string, replacement: string): string {
  if (!source.includes(anchor)) throw new Error(`dither.ts: shader has no '${anchor}'`);
  return source.replace(anchor, replacement);
}

/**
 * `PartsMaterial` that dithers by `INSTANCE_FADE` and tints by `INSTANCE_TINT`, for instanced enemy parts. Subclasses,
 * not instance `onBeforeCompile`s, as `PartsMaterial` explains; each also gives three a program cache key of its own.
 */
export class DitherPartsMaterial extends PartsMaterial {
  override onBeforeCompile(shader: ShaderSource): void {
    super.onBeforeCompile(shader);
    addDither(shader);
    addTint(shader);
  }
}

/** `MeshBasicMaterial` that dithers by `INSTANCE_FADE`, for the instanced health bar. */
export class DitherBasicMaterial extends MeshBasicMaterial {
  override onBeforeCompile(shader: ShaderSource): void {
    addDither(shader);
  }
}

/**
 * Shadow-pass material that dithers by `INSTANCE_FADE`, for an instanced enemy part's `depthMaterial`. Same packing as
 * three's own shadow depth material, and its built-in shader keeps instance morphs, so shadows still walk.
 */
export class DitherDepthMaterial extends MeshDepthMaterial {
  override onBeforeCompile(shader: ShaderSource): void {
    addDither(shader);
  }
}

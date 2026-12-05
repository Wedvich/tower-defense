/**
 * What `drawStats` in `bench.ts` counts, and how the result reads: WebGL calls per frame, triangles, and draw calls per
 * owner. No WebGL here, so `draws.test.mjs` runs it in Node.
 */
import type { Object3D } from 'three';

/** WebGL calls counted per frame by wrapping the context's prototype. */
export const GL_CALLS = ['drawElements', 'drawArrays', 'drawElementsInstanced', 'drawArraysInstanced', 'useProgram', 'bindVertexArray', 'bindTexture', 'bufferData', 'bufferSubData', 'uniformMatrix4fv', 'uniformMatrix3fv', 'uniform3fv', 'uniform4fv', 'uniform1f', 'uniform1i'] as const satisfies readonly (keyof WebGL2RenderingContext)[];

export type GlCall = (typeof GL_CALLS)[number];

/** A draw call's `mode`, `count` and `instanceCount`. */
export type DrawShape = readonly [mode: number, count: number, instances: number];

/** Argument `i` of a wrapped WebGL call, which the draw methods take as numbers. */
function numberAt(args: readonly unknown[], i: number): number {
  const value = args[i];
  if (typeof value !== 'number') throw new Error(`draw call argument ${i} is ${typeof value}, not a number`);
  return value;
}

/** The draw calls' `mode`, `count` and `instanceCount`, by method, from the call's arguments. */
export const DRAWS: Readonly<Partial<Record<GlCall, (args: readonly unknown[]) => DrawShape>>> = {
  drawElements: (args) => [numberAt(args, 0), numberAt(args, 1), 1],
  drawArrays: (args) => [numberAt(args, 0), numberAt(args, 2), 1],
  drawElementsInstanced: (args) => [numberAt(args, 0), numberAt(args, 1), numberAt(args, 4)],
  drawArraysInstanced: (args) => [numberAt(args, 0), numberAt(args, 2), numberAt(args, 3)],
};

/**
 * Draw calls per frame from `drawStats`'s `perFrame` counts, instanced ones included (#372: leaving them out read 676
 * for 682). Rounded: the counts are means over the pass's frames.
 */
export function drawCalls(perFrame: Readonly<Record<string, number>>): number {
  return Math.round(Object.keys(DRAWS).reduce((sum, name) => sum + (perFrame[name] ?? 0), 0));
}

/**
 * Triangles one draw call draws, counted as Three.js counts `renderer.info.render.triangles` (`WebGLInfo.update`):
 * the renderer's `WebGLRenderer` is private to `src/render/`, so the bench counts the same thing at the context.
 * Like Three.js, only `TRIANGLES` draws count; Three.js issues no strip or fan draws.
 */
export function trianglesOf(gl: { readonly TRIANGLES: number }, mode: number, count: number, instances: number): number {
  return mode === gl.TRIANGLES ? (count / 3) * instances : 0;
}

/**
 * Top-level scene objects whose draws are terrain (`WorldView.bind`): the §9 budget's "terrain + fog" row. `terrain`
 * since #358's chunks; `ground` and `path` before it, which a `--base` side can still be.
 */
export const TERRAIN_OWNERS = ['terrain', 'ground', 'path'];

/**
 * Who a drawn object belongs to: the name of its top-level object (the scene's child it hangs under), else its own
 * name, else its type. Entity pivots, the ground and the path tiles are named; effects mostly aren't.
 */
export function ownerOf(object: Object3D): string {
  let top = object;
  while (top.parent !== null && !isScene(top.parent)) top = top.parent;
  return top.name || object.name || object.type;
}

/** Three.js's own check (`isScene`), so a scene from another copy of Three.js still counts. */
function isScene(object: Object3D): boolean {
  return 'isScene' in object && object.isScene === true;
}

/** Draw calls per frame on terrain, from `drawStats`'s `owners`. */
export function terrainDrawCalls(owners: Readonly<Record<string, number>>): number {
  return Math.round(TERRAIN_OWNERS.reduce((sum, owner) => sum + (owners[owner] ?? 0), 0));
}

/** Draw calls per frame on the fog's meshes (#456), from `drawStats`'s `owners`: 0 with no fogged region in view. */
export function fogDrawCalls(owners: Readonly<Record<string, number>>): number {
  return Math.round(owners.fog ?? 0);
}

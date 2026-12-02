/**
 * What `drawStats` in `bench.js` counts, and how the result reads: WebGL calls per frame, triangles, and draw calls per
 * owner. No WebGL here, so `draws.test.mjs` runs it in Node.
 */

/** WebGL calls counted per frame by wrapping the context's prototype. */
export const GL_CALLS = ['drawElements', 'drawArrays', 'drawElementsInstanced', 'drawArraysInstanced', 'useProgram', 'bindVertexArray', 'bindTexture', 'bufferData', 'bufferSubData', 'uniformMatrix4fv', 'uniformMatrix3fv', 'uniform3fv', 'uniform4fv', 'uniform1f', 'uniform1i'];

/** The draw calls' `mode`, `count` and `instanceCount` arguments, by method. */
export const DRAWS = {
  drawElements: (mode, count) => [mode, count, 1],
  drawArrays: (mode, _first, count) => [mode, count, 1],
  drawElementsInstanced: (mode, count, _type, _offset, instances) => [mode, count, instances],
  drawArraysInstanced: (mode, _first, count, instances) => [mode, count, instances],
};

/**
 * Draw calls per frame from `drawStats`'s `perFrame` counts, instanced ones included (#372: leaving them out read 676
 * for 682). Rounded: the counts are means over the pass's frames.
 */
export function drawCalls(perFrame) {
  return Math.round(Object.keys(DRAWS).reduce((sum, name) => sum + (perFrame[name] ?? 0), 0));
}

/**
 * Triangles one draw call draws, counted as Three.js counts `renderer.info.render.triangles` (`WebGLInfo.update`):
 * the renderer's `WebGLRenderer` is private to `src/render/`, so the bench counts the same thing at the context.
 * Like Three.js, only `TRIANGLES` draws count; Three.js issues no strip or fan draws.
 */
export function trianglesOf(gl, mode, count, instances) {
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
export function ownerOf(object) {
  let top = object;
  while (top.parent !== null && top.parent.isScene !== true) top = top.parent;
  return top.name || object.name || object.type;
}

/** Draw calls per frame on terrain, from `drawStats`'s `owners`. */
export function terrainDrawCalls(owners) {
  return Math.round(TERRAIN_OWNERS.reduce((sum, owner) => sum + (owners[owner] ?? 0), 0));
}

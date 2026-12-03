import { Group, Mesh, Scene } from 'three';
import { describe, expect, it } from 'vitest';
import { DRAWS, drawCalls, GL_CALLS, ownerOf, terrainDrawCalls, trianglesOf } from './draws.ts';

const gl = { TRIANGLES: 4, LINES: 1 };

describe('drawCalls', () => {
  it('counts instanced draws with the plain ones', () => {
    // bigmap at default zoom (#372): 676 plain draws and 6 instanced ones (enemy bodies, their shadows, bars).
    const perFrame = { drawElements: 670, drawArrays: 6, drawElementsInstanced: 6, drawArraysInstanced: 0, useProgram: 18 };
    expect(drawCalls(perFrame)).toBe(682);
    expect(drawCalls({ ...perFrame, drawArraysInstanced: 2 })).toBe(684);
  });

  it('counts every draw method the page wraps, and nothing else', () => {
    for (const name of Object.keys(DRAWS)) expect(GL_CALLS).toContain(name);
    expect(drawCalls({ useProgram: 18, bindTexture: 40 })).toBe(0);
  });
});

describe('trianglesOf', () => {
  it('counts triangles per instance, and only for TRIANGLES draws', () => {
    expect(trianglesOf(gl, ...DRAWS.drawElements([gl.TRIANGLES, 36, 0, 0]))).toBe(12);
    expect(trianglesOf(gl, ...DRAWS.drawElementsInstanced([gl.TRIANGLES, 36, 0, 0, 400]))).toBe(4800);
    expect(trianglesOf(gl, ...DRAWS.drawArraysInstanced([gl.TRIANGLES, 0, 6, 10]))).toBe(20);
    expect(trianglesOf(gl, ...DRAWS.drawArrays([gl.LINES, 0, 120]))).toBe(0);
  });
});

describe('ownerOf', () => {
  it("names a drawn object by the scene's child it hangs under", () => {
    const scene = new Scene();
    const path = new Group();
    path.name = 'path';
    const tile = new Mesh();
    const pivot = new Group();
    pivot.name = 'tower.basic.pivot';
    const barrel = new Mesh();
    barrel.name = 'barrel';
    path.add(tile);
    pivot.add(barrel);
    scene.add(path, pivot);
    expect(ownerOf(tile)).toBe('path');
    expect(ownerOf(barrel)).toBe('tower.basic.pivot');
    expect(ownerOf(path)).toBe('path');
  });

  it("falls back to the drawn object's own name, then its type, under an unnamed top-level object", () => {
    const scene = new Scene();
    const effects = new Group();
    const flash = new Mesh();
    flash.name = 'effect.hit';
    effects.add(flash, new Mesh());
    scene.add(effects);
    expect(ownerOf(flash)).toBe('effect.hit');
    expect(ownerOf(effects.children[1])).toBe('Mesh');
  });
});

describe('terrainDrawCalls', () => {
  it('adds up the terrain chunks, or the ground and path before #358, not deposits or entities', () => {
    // bigmap zoomed out (#406's smoke run): path 145, ground 2; deposits are entities.
    expect(terrainDrawCalls({ path: 145, ground: 2, 'deposit.gold': 2, 'tower.basic': 363 })).toBe(147);
    expect(terrainDrawCalls({ terrain: 9, 'deposit.gold': 2, 'tower.basic': 363 })).toBe(9);
    expect(terrainDrawCalls({})).toBe(0);
  });
});

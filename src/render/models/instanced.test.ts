import { Mesh, MeshBasicMaterial, ShaderLib, type Object3D } from 'three';
import { describe, expect, it } from 'vitest';
import { DitherBasicMaterial, DitherDepthMaterial, DitherPartsMaterial } from './dither.ts';
import { INSTANCE_FADE, INSTANCE_TINT, createModel, instanced } from './index.ts';
import type { ShaderSource } from './merge.ts';

const ENEMIES = ['enemy.grunt', 'enemy.brute'] as const;

function meshNamed(model: Object3D, test: (mesh: Mesh) => boolean): Mesh | undefined {
  let found: Mesh | undefined;
  model.traverse((child) => {
    if (found === undefined && child instanceof Mesh && test(child)) found = child;
  });
  return found;
}

/** Runs `material`'s `onBeforeCompile` on three's own source for `lib`, as the renderer does before compiling. */
function compiled(
  material: DitherPartsMaterial | DitherDepthMaterial | DitherBasicMaterial,
  lib: 'standard' | 'depth' | 'basic',
): ShaderSource {
  const { vertexShader, fragmentShader, uniforms } = ShaderLib[lib];
  const shader: ShaderSource = { vertexShader, fragmentShader, uniforms: { ...uniforms } };
  material.onBeforeCompile(shader);
  return shader;
}

describe('instanced enemies and health bar', () => {
  it.each(ENEMIES)('%s has one body part on its model\'s geometry, morph targets kept', (assetId) => {
    const parts = instanced(assetId);
    const model = createModel(assetId);

    expect(parts.map((part) => part.name)).toEqual(['body']);
    const [body] = parts;
    expect(model).toBeInstanceOf(Mesh);
    expect(model instanceof Mesh && model.geometry).toBe(body?.geometry);
    expect(body?.geometry.morphAttributes.position?.length).toBeGreaterThanOrEqual(5);
    expect(body?.castShadow).toBe(true);
    expect(body?.material).toBeInstanceOf(DitherPartsMaterial);
    expect(body?.depthMaterial).toBeInstanceOf(DitherDepthMaterial);
  });

  it('shares one material and one shadow material across enemy types', () => {
    const [grunt] = instanced('enemy.grunt');
    const [brute] = instanced('enemy.brute');
    expect(grunt?.material).toBe(brute?.material);
    expect(grunt?.depthMaterial).toBe(brute?.depthMaterial);
  });

  it('draws the health bar as backing, fill and armour on the model\'s geometries, unlit and shadowless', () => {
    const parts = instanced('indicator.healthbar');
    const bar = createModel('indicator.healthbar');
    const modelFill = meshNamed(bar, (mesh) => mesh.name === 'fill');
    const modelArmour = meshNamed(bar, (mesh) => mesh.name === 'armour');
    const modelBacking = meshNamed(bar, (mesh) => mesh.name !== 'fill' && mesh.name !== 'armour');

    expect(parts.map((part) => part.name)).toEqual(['backing', 'fill', 'armour']);
    const [backing, fill, armour] = parts;
    expect(backing?.geometry).toBe(modelBacking?.geometry);
    expect(fill?.geometry).toBe(modelFill?.geometry);
    expect(armour?.geometry).toBe(modelArmour?.geometry);
    for (const part of parts) {
      expect(part.material, part.name).toBeInstanceOf(MeshBasicMaterial);
      expect(part.castShadow, part.name).toBe(false);
      expect(part.receiveShadow, part.name).toBe(false);
      expect(part.depthMaterial, part.name).toBeUndefined();
    }
  });

  it.each(['fill', 'armour'])('gives the %s a white material, so instanceColor alone sets its colour', (name) => {
    const part = instanced('indicator.healthbar').find((each) => each.name === name);
    expect(part?.material).toBeInstanceOf(DitherBasicMaterial);
    expect(part?.material instanceof MeshBasicMaterial && part.material.color.getHex()).toBe(0xffffff);
  });

  it('faces +z: the bar geometries lie flat in the XY plane', () => {
    for (const part of instanced('indicator.healthbar')) {
      part.geometry.computeBoundingBox();
      const box = part.geometry.boundingBox;
      expect(box?.max.z, part.name).toBeLessThan(0.01);
      expect(box?.min.z, part.name).toBeGreaterThanOrEqual(0);
    }
  });
});

describe('dither materials', () => {
  const cases = [
    ['enemy body', new DitherPartsMaterial(), 'standard'],
    ['enemy shadow', new DitherDepthMaterial(), 'depth'],
    ['health bar', new DitherBasicMaterial(), 'basic'],
  ] as const;

  it.each(cases)('%s declares INSTANCE_FADE and discards below it', (_, material, lib) => {
    const shader = compiled(material, lib);

    expect(shader.vertexShader).toContain(`attribute float ${INSTANCE_FADE};`);
    expect(shader.vertexShader).toContain(`vInstanceFade = ${INSTANCE_FADE};`);
    expect(shader.fragmentShader).toContain('varying float vInstanceFade;');
    expect(shader.fragmentShader).toMatch(/void main\(\) \{\n\tif \( ditherThreshold\( gl_FragCoord\.xy \) >= vInstanceFade \) discard;/);
  });

  it.each(cases)('%s keeps three\'s per-instance morph', (_, material, lib) => {
    const shader = compiled(material, lib);
    expect(shader.vertexShader).toContain('#include <morphinstance_vertex>');
    expect(shader.vertexShader).toContain('#include <morphtarget_vertex>');
  });

  it('keeps the parts material\'s own vertex-colour patch', () => {
    const shader = compiled(new DitherPartsMaterial(), 'standard');
    expect(shader.fragmentShader).toContain('uniform float colorMix;');
  });

  it('tints the enemy body by INSTANCE_TINT after the vertex-colour mix, before lighting', () => {
    const shader = compiled(new DitherPartsMaterial(), 'standard');

    expect(shader.vertexShader).toContain(`attribute vec4 ${INSTANCE_TINT};`);
    expect(shader.vertexShader).toContain(`vInstanceTint = ${INSTANCE_TINT};`);
    expect(shader.fragmentShader).toContain('varying vec4 vInstanceTint;');
    // tint.test.ts checks the colours this line draws against setStatusTint's.
    expect(shader.fragmentShader).toContain(
      'diffuseColor.rgb = mix( vColor.rgb, diffuse, colorMix );\n'
        + '\tdiffuseColor.rgb = mix( diffuseColor.rgb, vInstanceTint.yzw, vInstanceTint.x );\n'
        + '\t#include <alphamap_fragment>',
    );
  });

  it.each([cases[1], cases[2]])('%s has no tint', (_, material, lib) => {
    const shader = compiled(material, lib);
    expect(shader.vertexShader).not.toContain(INSTANCE_TINT);
    expect(shader.fragmentShader).not.toContain('vInstanceTint');
  });

  it('gives each dither material a program cache key apart from its undithered base', () => {
    expect(new DitherBasicMaterial().customProgramCacheKey()).not.toBe(new MeshBasicMaterial().customProgramCacheKey());
  });
});

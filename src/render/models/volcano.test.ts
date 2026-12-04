import { Box3, Color, Mesh, Object3D, Raycaster, ShaderLib, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { CAMERA_PITCH } from '../camera.ts';
import { CRATER_LAVA_HEIGHT, createModel, setVolcanoFill } from './index.ts';
import type { ShaderSource } from './merge.ts';
import { CRATER_RIM_HEIGHT, VolcanoMaterial, lavaColor } from './volcano.ts';

function volcano(): Mesh {
  const model = createModel('volcano.crater');
  if (!(model instanceof Mesh)) throw new Error('volcano.crater is not a single mesh');
  return model;
}

function material(model: Mesh): VolcanoMaterial {
  if (!(model.material instanceof VolcanoMaterial)) throw new Error('volcano.crater has no VolcanoMaterial');
  return model.material;
}

function compiled(model: Mesh): ShaderSource {
  const { vertexShader, fragmentShader, uniforms } = ShaderLib.standard;
  const shader: ShaderSource = { vertexShader, fragmentShader, uniforms: { ...uniforms } };
  material(model).onBeforeCompile(shader);
  return shader;
}

function glow(shader: ShaderSource): Color {
  const uniform: unknown = shader.uniforms.lavaGlow?.value;
  if (!(uniform instanceof Color)) throw new Error('no lavaGlow uniform');
  return uniform;
}

function luminance(color: Color): number {
  return 0.2126 * color.r + 0.7152 * color.g + 0.0722 * color.b;
}

describe('volcano.crater', () => {
  it('stands on the ground over its 3×3 footprint, spilling onto the ring but never past 5×5', () => {
    const box = new Box3().setFromObject(volcano());

    expect(box.min.y).toBeCloseTo(0, 5);
    for (const axis of ['x', 'z'] as const) {
      expect(box.min[axis]).toBeLessThan(-1.5);
      expect(box.max[axis]).toBeGreaterThan(1.5);
      expect(box.min[axis]).toBeGreaterThanOrEqual(-2.5);
      expect(box.max[axis]).toBeLessThanOrEqual(2.5);
    }
    expect(box.max.y).toBeGreaterThan(new Box3().setFromObject(createModel('tower.basic')).max.y);
  });

  const hidden = 'hides %s standing on the lava behind its rim, from the isometric camera at any yaw';
  it.each(['enemy.grunt', 'enemy.brute'])(hidden, (id) => {
    const crater = volcano();
    const enemy = createModel(id);
    enemy.position.y = CRATER_LAVA_HEIGHT;
    enemy.updateMatrixWorld(true);
    crater.updateMatrixWorld(true);
    const points: Vector3[] = [];
    enemy.traverse((child) => {
      if (!(child instanceof Mesh)) return;
      const position = child.geometry.getAttribute('position');
      for (let i = 0; i < position.count; i++) {
        const point = child.localToWorld(new Vector3().fromBufferAttribute(position, i));
        // Feet on the pool would hit the pool itself; anything clear of it must be behind rock.
        if (point.y > CRATER_LAVA_HEIGHT + 0.02) points.push(point);
      }
    });
    expect(points.length).toBeGreaterThan(0);

    const raycaster = new Raycaster();
    for (let yaw = 0; yaw < 360; yaw += 15) {
      const angle = (yaw * Math.PI) / 180;
      const toCamera = new Vector3(
        Math.cos(CAMERA_PITCH) * Math.sin(angle),
        Math.sin(CAMERA_PITCH),
        Math.cos(CAMERA_PITCH) * Math.cos(angle),
      );
      for (const point of points) {
        raycaster.set(point.clone().addScaledVector(toCamera, 20), toCamera.clone().negate());
        const [hit] = raycaster.intersectObject(crater);
        expect(hit?.distance ?? Infinity, `${id} point ${point.toArray().join(',')} seen at yaw ${yaw}`).toBeLessThan(
          20 - 1e-3,
        );
      }
    }
  });

  it('sets the lava below the rim and above the ground, so the terrain never covers the pool', () => {
    const box = new Box3().setFromObject(volcano());

    expect(CRATER_LAVA_HEIGHT).toBeGreaterThan(0);
    expect(CRATER_LAVA_HEIGHT).toBeLessThan(box.max.y - 1);
  });

  it('brightens the lava with the fill through one uniform, without touching the material or its program', () => {
    const model = volcano();
    const before = material(model);
    const shader = compiled(model);
    const uniform = glow(shader);
    const brightness: number[] = [];

    for (const ratio of [0, 0.25, 0.5, 0.75, 1]) {
      setVolcanoFill(model, ratio);
      brightness.push(luminance(uniform));
    }

    expect(model.material).toBe(before);
    expect(before.version).toBe(0);
    expect(glow(compiled(model))).toBe(uniform);
    for (let i = 1; i < brightness.length; i++) expect(brightness[i]).toBeGreaterThan(brightness[i - 1] ?? Infinity);
  });

  it('clamps the fill, and treats a ratio that is not a number as empty', () => {
    const model = volcano();
    const glowAt = (ratio: number): Color => {
      setVolcanoFill(model, ratio);
      return glow(compiled(model)).clone();
    };

    expect(glowAt(3)).toEqual(lavaColor(1, new Color()));
    expect(glowAt(-1)).toEqual(lavaColor(0, new Color()));
    expect(glowAt(Number.NaN)).toEqual(lavaColor(0, new Color()));
  });

  it('keeps each volcano\'s fill its own, and leaves other objects alone', () => {
    const a = volcano();
    const b = volcano();
    setVolcanoFill(a, 1);
    const other = new Object3D();
    setVolcanoFill(other, 1);

    expect(a.geometry).toBe(b.geometry);
    expect(material(a).fill).toBe(1);
    expect(material(b).fill).toBe(0);
  });

  it('draws the lava and its glow from the shader patch', () => {
    const shader = compiled(volcano());

    expect(shader.vertexShader).toContain('attribute vec3 lava;');
    expect(shader.fragmentShader).toContain('uniform vec3 lavaGlow;');
    expect(shader.fragmentShader).toContain('uniform float lavaFill;');
    expect(shader.fragmentShader).toMatch(/outgoingLight = mix\( outgoingLight, lavaGlow, flow \)/);
  });

  it('lets its lava tongues flow further down the slope as the meter fills, in the same uniform', () => {
    const model = volcano();
    const shader = compiled(model);
    const fill = (): unknown => shader.uniforms.lavaFill?.value;
    const lava = model.geometry.getAttribute('lava');
    const position = model.geometry.getAttribute('position');
    // Lowest point of the slope that is molten at a fill: what the player sees as how far the lava has run.
    const lowestFlowing = (ratio: number): number => {
      let lowest = Infinity;
      for (let i = 0; i < lava.count; i++) {
        const tongue = lava.getX(i) === 1 && lava.getZ(i) >= 0;
        if (tongue && lava.getZ(i) <= ratio) lowest = Math.min(lowest, position.getY(i));
      }
      return lowest;
    };

    setVolcanoFill(model, 0.5);
    expect(fill()).toBe(0.5);
    setVolcanoFill(model, 2);
    expect(fill()).toBe(1);
    expect(glow(compiled(model))).toBe(glow(shader));

    expect(lowestFlowing(0)).toBeGreaterThan(CRATER_RIM_HEIGHT - 0.2);
    expect(lowestFlowing(0.5)).toBeLessThan(lowestFlowing(0));
    expect(lowestFlowing(1)).toBeLessThan(lowestFlowing(0.5));
    expect(lowestFlowing(1)).toBeLessThan(0.5);
  });

  it('stays within budget: at most 5 k triangles and 4 draw calls with shadows', () => {
    const model = volcano();
    let triangles = 0;
    let drawCalls = 0;
    model.traverse((child) => {
      if (!(child instanceof Mesh)) return;
      const geometry = child.geometry;
      triangles += (geometry.index?.count ?? geometry.getAttribute('position').count) / 3;
      drawCalls += child.castShadow ? 2 : 1;
    });

    expect(triangles).toBeLessThanOrEqual(5000);
    expect(drawCalls).toBeLessThanOrEqual(4);
  });
});

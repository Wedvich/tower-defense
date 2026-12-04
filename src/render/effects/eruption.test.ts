import { InstancedMesh, Matrix4, Mesh, Scene, Vector3, type BufferGeometry, type Object3D } from 'three';
import { describe, expect, it } from 'vitest';
import { DT, type GameEvent } from '../../sim/index.ts';
import { hopPose, HOP_TICKS, type Hop } from '../hop.ts';
import { CRATER_FOOT_RADIUS, CRATER_RIM_HEIGHT } from '../models/volcano.ts';
import { createEruption, ERUPTION_SECONDS } from './eruption.ts';
import { createEffects, type EffectsFrame } from './index.ts';
import { frame, playFrames } from './testing.ts';

const FRAME = 1 / 60;
/** Game seconds from the eruption's event to the leaking enemy's hop landing, when the eruption starts. */
const HOP_SECONDS = HOP_TICKS * DT;
/** The frame drawn at `gameTicks`. The eruption plays at its event's `x, y`, not the crater. */
const at = (gameTicks: number): EffectsFrame => ({ crater: { x: 30, y: 30 }, gameTicks });

const erupted = (eruption: number, x = 30, y = 30, tick = 900): GameEvent => ({
  type: 'volcanoErupted',
  eruption,
  threshold: 20,
  x,
  y,
  tick,
});

function eruptions(scene: Scene): Object3D[] {
  return scene.children.filter((child) => child.name === 'effect.eruption');
}

function part(effect: Object3D, name: string): Object3D {
  const found = effect.getObjectByName(name);
  if (found === undefined) throw new Error(`no part ${name}`);
  return found;
}

function triangles(geometry: BufferGeometry): number {
  return (geometry.index?.count ?? geometry.getAttribute('position').count) / 3;
}

/** What the effect costs this frame: a draw call per visible mesh, twice if it casts a shadow, and its triangles. */
function cost(effect: Object3D): { drawCalls: number; triangles: number } {
  let drawCalls = 0;
  let total = 0;
  effect.traverseVisible((child) => {
    if (!(child instanceof Mesh)) return;
    drawCalls += child.castShadow ? 2 : 1;
    total += triangles(child.geometry) * (child instanceof InstancedMesh ? child.count : 1);
  });
  return { drawCalls, triangles: total };
}

/** Every bomb's position relative to the effect, and its size, from its instance matrix. */
function bombs(effect: Object3D): { position: Vector3; size: number }[] {
  const mesh = part(effect, 'bombs');
  if (!(mesh instanceof InstancedMesh)) throw new Error('bombs is not instanced');
  const matrix = new Matrix4();
  return Array.from({ length: mesh.count }, (_, i) => {
    mesh.getMatrixAt(i, matrix);
    return { position: new Vector3().setFromMatrixPosition(matrix), size: new Vector3().setFromMatrixScale(matrix).x };
  });
}

function pose(effect: Object3D): number[] {
  const values: number[] = [];
  effect.traverse((child) => {
    values.push(...child.position.toArray(), ...child.scale.toArray(), child.visible ? 1 : 0);
    if (child instanceof InstancedMesh) values.push(...child.instanceMatrix.array, ...(child.instanceColor?.array ?? []));
  });
  return values;
}

describe('effect.eruption', () => {
  it('plays on volcanoErupted at its x, y, HOP_TICKS later, for about 2 s of game time, then leaves the scene', () => {
    expect(ERUPTION_SECONDS).toBeGreaterThanOrEqual(1.8);
    expect(ERUPTION_SECONDS).toBeLessThanOrEqual(2.2);
    const scene = new Scene();
    const effects = createEffects(scene);

    frame(effects, [erupted(1, 30.5, 12.5)], at(900));
    // The enemy that filled the meter is still in its hop: it lands first.
    for (let tick = 1; tick < HOP_TICKS; tick++) effects.update(DT);
    expect(eruptions(scene)).toHaveLength(0);
    effects.update(DT);
    expect(eruptions(scene).map((effect) => effect.position.toArray())).toEqual([[30.5, 0, 12.5]]);

    for (let elapsed = 0; elapsed < ERUPTION_SECONDS - 2 * FRAME; elapsed += FRAME) effects.update(FRAME);
    expect(eruptions(scene)).toHaveLength(1);
    effects.update(3 * FRAME);
    expect(scene.children).toHaveLength(0);
  });

  // The leak that fills the meter and the eruption share a step: `step` within its frame (1 = the frame's first), and
  // no later step of the frame emits anything.
  it.each([
    { speed: 1, alpha: 0, step: 1 },
    { speed: 1, alpha: 0.5, step: 1 },
    { speed: 2, alpha: 0, step: 2 },
    { speed: 2, alpha: 0.5, step: 1 },
    { speed: 4, alpha: 0, step: 4 },
    { speed: 4, alpha: 0.75, step: 4 },
    { speed: 4, alpha: 0.5, step: 2 },
  ])('starts on the first frame the filling hop is gone, at ×$speed, alpha $alpha, step $step', ({ speed, alpha, step }) => {
    const scene = new Scene();
    const effects = createEffects(scene);
    const tick = 900;
    const leak: GameEvent = { type: 'enemyLeaked', entity: 5, x: 31.5, y: 30, assetId: 'enemy.grunt', fill: 20, tick };
    const hop: Hop = { entity: 5, assetId: 'enemy.grunt', from: { x: 31.5, y: 30 }, to: { x: 30, y: 30 }, tick };
    const landed: number[] = [];

    playFrames(effects, {
      crater: { x: 30, y: 30 },
      from: tick - speed - step,
      speed,
      alpha,
      frames: Math.ceil(40 / speed),
      events: (at) => (at === tick ? [leak, erupted(1, 30, 30, tick)] : []),
      drawn: (gameTicks) => {
        const count = eruptions(scene).length;
        if (hopPose(hop, gameTicks) !== undefined) expect(count).toBe(0);
        else landed.push(count);
      },
    });
    expect(landed[0]).toBe(1);
  });

  it('stays within 10 draw calls and 10 k triangles on every frame, and casts no shadow', () => {
    const effect = createEruption();
    effect.start(0, 0, 7);
    let drawCalls = 0;
    let peak = 0;
    do {
      const now = cost(effect.object);
      drawCalls = Math.max(drawCalls, now.drawCalls);
      peak = Math.max(peak, now.triangles);
    } while (effect.update(FRAME));

    expect(drawCalls).toBeLessThanOrEqual(10);
    expect(peak).toBeLessThanOrEqual(10_000);
    effect.object.traverse((child) => expect(child.castShadow).toBe(false));
  });

  it('bursts from the rim on the first frame', () => {
    const effect = createEruption();
    effect.start(0, 0, 3);

    const flash = part(effect.object, 'flash');
    expect(flash.scale.x).toBeGreaterThan(0.5);
    expect(flash.position.y).toBeGreaterThanOrEqual(CRATER_RIM_HEIGHT);
  });

  it('throws every bomb above the rim and down onto the ground clear of the cone, inside the shock ring', () => {
    for (const seed of [1, 2, 3, 99, 12345]) {
      const effect = createEruption();
      effect.start(0, 0, seed);
      let highest = 0;
      // Just before the end, while the fade-out has shrunk the bombs but not to nothing.
      for (let elapsed = 0; elapsed < ERUPTION_SECONDS - 0.1; elapsed += FRAME) {
        effect.update(FRAME);
        for (const { position } of bombs(effect.object)) highest = Math.max(highest, position.y);
      }

      expect(highest).toBeGreaterThan(CRATER_RIM_HEIGHT + 1);
      for (const { position, size } of bombs(effect.object)) {
        expect(size).toBeGreaterThan(0);
        expect(position.y).toBeLessThan(0.2);
        const out = Math.hypot(position.x, position.z);
        expect(out).toBeGreaterThan(CRATER_FOOT_RADIUS);
        expect(out).toBeLessThan(7);
      }
    }
  });

  it.each([2, 4])('poses the same after one ×%i frame as after that many frames, so ×2 and ×4 match ×1', (speed) => {
    const fast = createEruption();
    const slow = createEruption();
    fast.start(4, 5, 11);
    slow.start(4, 5, 11);

    for (let frames = 0; frames < 100 / speed; frames++) {
      fast.update(speed * FRAME);
      for (let i = 0; i < speed; i++) slow.update(FRAME);
      const [a, b] = [pose(fast.object), pose(slow.object)];
      expect(a).toHaveLength(b.length);
      for (let i = 0; i < a.length; i++) expect(a[i]).toBeCloseTo(b[i] ?? Number.NaN, 6);
    }
  });

  it('does not move while paused (0 game seconds)', () => {
    const effect = createEruption();
    effect.start(0, 0, 9);
    effect.update(0.4);
    const frozen = pose(effect.object);

    for (let i = 0; i < 10; i++) expect(effect.update(0)).toBe(true);

    expect(pose(effect.object)).toEqual(frozen);
  });

  it('caps concurrent eruptions at 2 by restarting the oldest, reuses finished ones, and clear removes them', () => {
    const scene = new Scene();
    const effects = createEffects(scene);

    frame(effects, [erupted(1), erupted(2), erupted(3, 8, 9)], at(900));
    effects.update(HOP_SECONDS);
    const running = eruptions(scene);
    expect(running).toHaveLength(2);
    expect(running.map((effect) => effect.position.x).sort((a, b) => a - b)).toEqual([8, 30]);

    effects.update(ERUPTION_SECONDS);
    expect(scene.children).toHaveLength(0);
    frame(effects, [erupted(4)], at(900));
    effects.update(HOP_SECONDS);
    expect(running).toContain(eruptions(scene)[0]);

    effects.clear();
    expect(scene.children).toHaveLength(0);
  });
});

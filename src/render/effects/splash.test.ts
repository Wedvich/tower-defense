import { InstancedMesh, Matrix4, Mesh, Scene, Vector3, type BufferGeometry, type Object3D } from 'three';
import { describe, expect, it } from 'vitest';
import { DT, type GameEvent } from '../../sim/index.ts';
import { hopPose, HOP_TICKS, type Hop } from '../hop.ts';
import { createModel } from '../models/index.ts';
import { CRATER_LAVA_HEIGHT, CRATER_RIM_HEIGHT } from '../models/volcano.ts';
import { createEffects } from './index.ts';
import { createSplash, SPLASH_SECONDS } from './splash.ts';
import { frame, playFrames } from './testing.ts';

const FRAME = 1 / 60;
const HOP_SECONDS = HOP_TICKS * DT;
/** The crater's opening at the rim (the volcano's rim ring is 0.84 across ± its roughness). */
const RIM_RADIUS = 0.8;

const leaked = (entity: number, tick = 600, x = 21.5, y = 18.5): GameEvent => ({
  type: 'enemyLeaked',
  entity,
  x,
  y,
  assetId: 'enemy.grunt',
  fill: 1,
  tick,
});

/** A scene with the volcano stood on the crater at `(x, y)`, as render places it. */
function withVolcano(x = 20, y = 20): { scene: Scene; volcano: Object3D } {
  const scene = new Scene();
  const volcano = createModel('volcano.crater');
  volcano.name = 'volcano';
  volcano.position.set(x, 0, y);
  scene.add(volcano);
  return { scene, volcano };
}

function splashes(scene: Scene): Object3D[] {
  return scene.children.filter((child) => child.name === 'effect.splash');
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

/** Every drop's position relative to the effect, and its size, from its instance matrix. */
function drops(effect: Object3D): { position: Vector3; size: number }[] {
  const mesh = part(effect, 'drops');
  if (!(mesh instanceof InstancedMesh)) throw new Error('drops is not instanced');
  const matrix = new Matrix4();
  return Array.from({ length: mesh.count }, (_, i) => {
    mesh.getMatrixAt(i, matrix);
    return { position: new Vector3().setFromMatrixPosition(matrix), size: new Vector3().setFromMatrixScale(matrix).x };
  });
}

/** The highest point of the effect above its origin: the spout's top or the highest drop still drawn. */
function top(effect: Object3D): number {
  const spout = part(effect, 'spout');
  let highest = spout.visible ? spout.position.y + spout.scale.y : 0;
  for (const { position, size } of drops(effect)) if (size > 0) highest = Math.max(highest, position.y);
  return highest;
}

function pose(effect: Object3D): number[] {
  const values: number[] = [];
  effect.traverse((child) => {
    values.push(...child.position.toArray(), ...child.scale.toArray(), child.visible ? 1 : 0);
    if (child instanceof InstancedMesh) values.push(...child.instanceMatrix.array, ...(child.instanceColor?.array ?? []));
  });
  return values;
}

describe('effect.splash', () => {
  it('plays on enemyLeaked at the crater centre when the hop lands, HOP_TICKS later, then leaves the scene', () => {
    const { scene } = withVolcano(20, 20);
    const effects = createEffects(scene);

    // The leak is on the rim, not the centre: the splash goes where the hop ends.
    frame(effects, [leaked(5, 600, 21.5, 18.5)]);
    for (let tick = 1; tick < HOP_TICKS; tick++) effects.update(DT);
    expect(splashes(scene)).toHaveLength(0);
    effects.update(DT);
    expect(splashes(scene).map((effect) => effect.position.toArray())).toEqual([[20, 0, 20]]);

    for (let elapsed = 0; elapsed < SPLASH_SECONDS - 2 * FRAME; elapsed += FRAME) effects.update(FRAME);
    expect(splashes(scene)).toHaveLength(1);
    effects.update(3 * FRAME);
    expect(splashes(scene)).toHaveLength(0);
  });

  // `step` is the leak's step within its frame (1 = the frame's first). Effects take the frame's newest event for now:
  // when the last step emitted none (`lastStep: false`) the splash is due late, but at a steady speed on the same frame.
  it.each([
    { speed: 1, alpha: 0, step: 1, lastStep: true },
    { speed: 1, alpha: 0.5, step: 1, lastStep: true },
    { speed: 4, alpha: 0, step: 4, lastStep: true },
    { speed: 4, alpha: 0.75, step: 4, lastStep: true },
    { speed: 4, alpha: 0.5, step: 2, lastStep: true },
    { speed: 4, alpha: 0.5, step: 2, lastStep: false },
  ])(
    'starts on the first frame the hop is gone, at ×$speed, alpha $alpha (leak on step $step, event on last: $lastStep)',
    ({ speed, alpha, step, lastStep }) => {
      const { scene } = withVolcano(20, 20);
      const effects = createEffects(scene);
      const from = 596;
      const tick = from + speed + step;
      const frameEnd = from + 2 * speed;
      const hop: Hop = { entity: 5, assetId: 'enemy.grunt', from: { x: 21.5, y: 18.5 }, to: { x: 20, y: 20 }, tick };
      const hit: GameEvent = { type: 'enemyHit', entity: 9, x: 0, y: 0, height: 0.5, damage: 1, tick: frameEnd };
      const landed: number[] = [];

      playFrames(effects, {
        from,
        speed,
        alpha,
        frames: Math.ceil(40 / speed),
        events: (at) => [...(at === tick ? [leaked(5, tick)] : []), ...(lastStep && at === frameEnd ? [hit] : [])],
        drawn: (gameTicks) => {
          const count = splashes(scene).length;
          if (hopPose(hop, gameTicks) !== undefined) expect(count).toBe(0);
          else landed.push(count);
        },
      });
      expect(landed[0]).toBe(1);
    },
  );

  it('starts a leak from an earlier step of the same frame that much sooner, as its hop lands sooner', () => {
    const { scene } = withVolcano();
    const effects = createEffects(scene);

    // At ×4 one frame carries four steps: the first leak's hop is three ticks along when render first sees it.
    frame(effects, [leaked(1, 600), leaked(2, 603)], 4 * DT);
    effects.update((HOP_TICKS - 3) * DT);
    expect(splashes(scene)).toHaveLength(1);
    effects.update(3 * DT);
    expect(splashes(scene)).toHaveLength(2);
  });

  it('runs a splash that starts mid-frame on by the rest of the frame, so a long ×4 frame lands it where ×1 would', () => {
    const { scene: fastScene } = withVolcano();
    const { scene: slowScene } = withVolcano();
    const fast = createEffects(fastScene);
    const slow = createEffects(slowScene);
    // The frame's newest step is 2 ticks past the leak, so the hop lands 22 ticks on: inside the 6th ×4 frame.
    const batch: GameEvent[] = [leaked(3, 600), { type: 'pauseChanged', paused: false, tick: 602 }];
    frame(fast, batch, 4 * DT);
    frame(slow, batch);

    for (let i = 0; i < 7; i++) fast.update(4 * DT);
    for (let tick = 0; tick < 28; tick++) slow.update(DT);

    const [a, b] = [splashes(fastScene)[0], splashes(slowScene)[0]];
    if (a === undefined || b === undefined) throw new Error('no splash');
    const [poseA, poseB] = [pose(a), pose(b)];
    expect(poseA).toHaveLength(poseB.length);
    for (let i = 0; i < poseA.length; i++) expect(poseA[i]).toBeCloseTo(poseB[i] ?? Number.NaN, 6);
  });

  it('plays nothing on a map without a crater, where render takes the volcano out of the scene', () => {
    const { scene, volcano } = withVolcano();
    const effects = createEffects(scene);
    scene.remove(volcano);

    frame(effects, [leaked(1)]);
    effects.update(HOP_SECONDS + SPLASH_SECONDS / 2);
    expect(scene.children).toHaveLength(0);

    // Back on a map with a crater elsewhere: the volcano is the same object, moved.
    volcano.position.set(40, 0, 8);
    scene.add(volcano);
    frame(effects, [leaked(2)]);
    effects.update(HOP_SECONDS);
    expect(splashes(scene).map((effect) => effect.position.toArray())).toEqual([[40, 0, 8]]);
  });

  it('costs at most 2 draw calls and a few hundred triangles on every frame, and casts no shadow', () => {
    const effect = createSplash();
    effect.start(0, 0, 7);
    let drawCalls = 0;
    let peak = 0;
    do {
      const now = cost(effect.object);
      drawCalls = Math.max(drawCalls, now.drawCalls);
      peak = Math.max(peak, now.triangles);
    } while (effect.update(FRAME));

    expect(drawCalls).toBeLessThanOrEqual(2);
    expect(peak).toBeLessThanOrEqual(500);
    effect.object.traverse((child) => expect(child.castShadow).toBe(false));
  });

  it('rises out of the lava over the rim within a few frames, and every drop stays inside the crater', () => {
    for (const seed of [1, 2, 3, 99, 12345]) {
      const effect = createSplash();
      effect.start(0, 0, seed);
      expect(part(effect.object, 'spout').position.y).toBeCloseTo(CRATER_LAVA_HEIGHT, 5);
      for (let frame = 0; frame < 4; frame++) effect.update(FRAME);
      expect(top(effect.object)).toBeGreaterThan(CRATER_RIM_HEIGHT);

      let highest = 0;
      while (effect.update(FRAME)) {
        for (const { position, size } of drops(effect.object)) {
          if (size === 0) continue;
          highest = Math.max(highest, position.y);
          expect(position.y).toBeGreaterThanOrEqual(CRATER_LAVA_HEIGHT);
          // Above the rim a drop is in the open; it falls back through the opening, never onto the slope.
          if (position.y > CRATER_RIM_HEIGHT) expect(Math.hypot(position.x, position.z)).toBeLessThan(RIM_RADIUS);
        }
      }
      expect(highest).toBeGreaterThan(CRATER_RIM_HEIGHT + 0.5);
    }
  });

  it.each([2, 4])('poses the same after one ×%i frame as after that many frames, so ×2 and ×4 match ×1', (speed) => {
    const fast = createSplash();
    const slow = createSplash();
    fast.start(4, 5, 11);
    slow.start(4, 5, 11);

    for (let frames = 0; frames < 60 / speed; frames++) {
      fast.update(speed * FRAME);
      for (let i = 0; i < speed; i++) slow.update(FRAME);
      const [a, b] = [pose(fast.object), pose(slow.object)];
      expect(a).toHaveLength(b.length);
      for (let i = 0; i < a.length; i++) expect(a[i]).toBeCloseTo(b[i] ?? Number.NaN, 6);
    }
  });

  it('does not move while paused (0 game seconds), and a pending splash waits too', () => {
    const effect = createSplash();
    effect.start(0, 0, 9);
    effect.update(0.2);
    const frozen = pose(effect.object);
    for (let i = 0; i < 10; i++) expect(effect.update(0)).toBe(true);
    expect(pose(effect.object)).toEqual(frozen);

    const { scene } = withVolcano();
    const effects = createEffects(scene);
    frame(effects, [leaked(1)]);
    for (let i = 0; i < 100; i++) effects.update(0);
    effects.update(HOP_SECONDS - DT);
    expect(splashes(scene)).toHaveLength(0);
  });

  it('caps concurrent splashes at 16 by restarting the oldest, reuses finished ones, and clear drops pending ones', () => {
    const { scene } = withVolcano();
    const effects = createEffects(scene);

    frame(effects, Array.from({ length: 20 }, (_, i) => leaked(i + 1)));
    effects.update(HOP_SECONDS);
    const running = splashes(scene);
    expect(running).toHaveLength(16);

    effects.update(SPLASH_SECONDS);
    expect(splashes(scene)).toHaveLength(0);
    frame(effects, [leaked(30)]);
    effects.update(HOP_SECONDS);
    expect(running).toContain(splashes(scene)[0]);

    frame(effects, [leaked(31)]);
    effects.clear();
    effects.update(HOP_SECONDS);
    expect(splashes(scene)).toHaveLength(0);
  });
});

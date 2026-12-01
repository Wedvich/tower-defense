import { Mesh, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { CAMERA_ROTATION } from '../camera.ts';
import { createDeath, DEATH_SECONDS } from './death.ts';
import { pop, type Effect } from './effect.ts';
import { createHit, HIT_SECONDS } from './hit.ts';
import { createMiss } from './miss.ts';
import { createTowerLand } from './towerLand.ts';

describe.each([
  { name: 'effect.hit', create: createHit, seconds: HIT_SECONDS, visibleSize: 0.23 },
  { name: 'effect.death', create: createDeath, seconds: DEATH_SECONDS, visibleSize: 0.3 },
])('$name', ({ create, seconds, visibleSize }) => {
  it('draws its flash at a clearly visible size on the frame it starts', () => {
    const effect = create();
    effect.start(2, 3, 7);

    const flash = effect.object.getObjectByName('flash');
    expect(flash?.scale.x).toBeGreaterThanOrEqual(visibleSize);
  });

  it('still pops: flash grows after the first frame, then is gone when the effect ends', () => {
    const effect = create();
    effect.start(2, 3, 7);
    const flash = effect.object.getObjectByName('flash');
    const first = flash?.scale.x ?? 0;

    effect.update(seconds * 0.1);
    expect(flash?.scale.x).toBeGreaterThan(first);
    expect(effect.update(seconds)).toBe(false);
  });
});

describe('effect.hit sparks', () => {
  it('start close to contact and fan upward and toward the camera', () => {
    const effect = createHit();
    effect.start(2, 3, 7);

    const sparks = effect.object.children
      .filter((child) => child.name === 'spark')
      .map((spark) => ({ spark, origin: spark.position.clone() }));
    expect(sparks.length).toBeGreaterThan(0);
    effect.update(1 / 60);

    const up = new Vector3(0, 1, 0).applyEuler(CAMERA_ROTATION);
    const towardCamera = new Vector3(0, 0, 1).applyEuler(CAMERA_ROTATION);
    for (const { spark, origin } of sparks) {
      expect(origin.length()).toBeLessThan(0.1);
      const motion = spark.position.clone().sub(origin);
      expect(motion.dot(up)).toBeGreaterThan(0);
      expect(motion.dot(towardCamera)).toBeGreaterThan(0);
    }
  });
});

const FRAME = 1 / 60;

/** A fresh effect, started; `effect.miss` dropped straight down (speed 0, so it lands on its origin) to its first puff frame. */
function started(create: () => Effect): Effect {
  const effect = create();
  effect.start(2, 3, 7);
  return effect;
}

function missAtPuff(): Effect {
  const effect = createMiss();
  effect.start(2, 3, 7);
  effect.fly(0.7, 0);
  const bolt = effect.object.getObjectByName('bolt');
  while (bolt !== undefined && bolt.scale.x > 0) effect.update(FRAME);
  return effect;
}

// Pooled effects reuse their meshes, so a part a loop skips keeps its last pose: a frozen spark or puff.
describe.each([
  { name: 'effect.hit', play: () => started(createHit) },
  { name: 'effect.death', play: () => started(createDeath) },
  { name: 'effect.towerLand', play: () => started(createTowerLand) },
  { name: 'effect.miss', play: missAtPuff },
])('$name', ({ play }) => {
  it('animates every part: each is visible, moves, and sits out from the centre it spreads from', () => {
    const effect = play();
    // The flash (and the hit's core, drawn with the flash's geometry) stays on the centre by design.
    const flash = effect.object.getObjectByName('flash');
    const flashGeometry = flash instanceof Mesh ? flash.geometry : undefined;
    const parts = effect.object.children.filter(
      (child) => child.name !== 'bolt' && !(child instanceof Mesh && child.geometry === flashGeometry),
    );
    const starts = parts.map((part) => part.position.clone());

    for (let frame = 0; frame < 6; frame++) expect(effect.update(FRAME)).toBe(true);

    expect(parts.length).toBeGreaterThan(3);
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      const start = starts[i];
      if (part === undefined || start === undefined) throw new Error('parts differ');
      expect(part.scale.x).toBeGreaterThan(0);
      expect(part.position.distanceTo(start)).toBeGreaterThan(1e-3);
      expect(Math.hypot(part.position.x, part.position.z)).toBeGreaterThan(0.02);
    }
  });
});

describe('pop', () => {
  it('starts at the given floor, peaks at 1 and ends at 0', () => {
    expect(pop(0, 0.25)).toBe(0);
    expect(pop(0, 0.25, 0.6)).toBe(0.6);
    expect(pop(0.25, 0.25, 0.6)).toBe(1);
    expect(pop(1, 0.25, 0.6)).toBe(0);
    expect(pop(-0.1, 0.25, 0.6)).toBe(0);
  });
});

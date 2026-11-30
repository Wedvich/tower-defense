import { describe, expect, it } from 'vitest';
import { createDeath, DEATH_SECONDS } from './death.ts';
import { pop } from './effect.ts';
import { createHit, HIT_SECONDS } from './hit.ts';

// Flash geometry spans 1 tile at scale 1. A hit lands inside the grunt's 0.3-wide head, so less is hidden.
const VISIBLE_SIZE = 0.3;
const HEAD_HALF_WIDTH = 0.15;

describe.each([
  { name: 'effect.hit', create: createHit, seconds: HIT_SECONDS },
  { name: 'effect.death', create: createDeath, seconds: DEATH_SECONDS },
])('$name', ({ create, seconds }) => {
  it('draws its flash at a clearly visible size on the frame it starts', () => {
    const effect = create();
    effect.start(2, 3, 7);

    const flash = effect.object.getObjectByName('flash');
    expect(flash?.scale.x).toBeGreaterThanOrEqual(VISIBLE_SIZE);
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
  it('start outside the grunt head the hit lands in, so they show on the first frame', () => {
    const effect = createHit();
    effect.start(2, 3, 7);

    const sparks = effect.object.children.filter((child) => child.name !== 'flash' && child.position.lengthSq() > 0);
    expect(sparks.length).toBeGreaterThan(0);
    for (const spark of sparks) expect(Math.hypot(spark.position.x, spark.position.z)).toBeGreaterThan(HEAD_HALF_WIDTH);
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

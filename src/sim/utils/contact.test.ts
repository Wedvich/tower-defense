import { describe, expect, it } from 'vitest';
import { firstContact } from './contact.ts';

describe('firstContact', () => {
  const centre = { x: 5, y: 5 };

  it('finds the near side of the circle on a segment through it', () => {
    expect(firstContact({ x: 0, y: 5 }, { x: 10, y: 5 }, centre, 1)).toBeCloseTo(0.4, 12);
  });

  it('touches a circle the segment only grazes, at its tangent point', () => {
    expect(firstContact({ x: 0, y: 4 }, { x: 10, y: 4 }, centre, 1)).toBeCloseTo(0.5, 12);
  });

  it('puts the contact on both the segment and the circle, off-axis too', () => {
    const from = { x: 1, y: 2 };
    const to = { x: 8, y: 6.5 };
    const t = firstContact(from, to, centre, 0.7);
    if (t === null) throw new Error('no contact');
    const at = { x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t };
    expect(Math.hypot(at.x - centre.x, at.y - centre.y)).toBeCloseTo(0.7, 12);
  });

  it('misses a circle the segment passes by, stops short of, or leads away from', () => {
    expect(firstContact({ x: 0, y: 3 }, { x: 10, y: 3 }, centre, 1)).toBeNull();
    expect(firstContact({ x: 0, y: 5 }, { x: 3.9, y: 5 }, centre, 1)).toBeNull();
    expect(firstContact({ x: 7, y: 5 }, { x: 10, y: 5 }, centre, 1)).toBeNull();
  });

  it('touches at the start when the segment starts inside, and handles a segment of no length', () => {
    expect(firstContact({ x: 5.5, y: 5 }, { x: 10, y: 5 }, centre, 1)).toBe(0);
    expect(firstContact({ x: 0, y: 0 }, { x: 0, y: 0 }, centre, 1)).toBeNull();
  });

  it('touches when the segment ends exactly on the circle', () => {
    expect(firstContact({ x: 0, y: 5 }, { x: 4, y: 5 }, centre, 1)).toBeCloseTo(1, 12);
  });
});

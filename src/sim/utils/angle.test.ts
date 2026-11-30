import { describe, expect, it } from 'vitest';
import { angleDelta, lerpAngle, turnToward } from './angle.ts';

const deg = (degrees: number): number => (degrees * Math.PI) / 180;

describe('angleDelta', () => {
  it('takes the short way across ±180°', () => {
    expect(angleDelta(deg(170), deg(-170))).toBeCloseTo(deg(20), 12);
    expect(angleDelta(deg(-170), deg(170))).toBeCloseTo(deg(-20), 12);
    expect(angleDelta(deg(10), deg(30))).toBeCloseTo(deg(20), 12);
  });

  it('wraps headings that are several turns apart', () => {
    expect(angleDelta(deg(720 + 10), deg(-10))).toBeCloseTo(deg(-20), 12);
  });
});

describe('turnToward', () => {
  it('turns by at most the step, the short way round', () => {
    expect(turnToward(deg(170), deg(-150), deg(12))).toBeCloseTo(deg(182), 12);
    expect(turnToward(deg(0), deg(-90), deg(12))).toBeCloseTo(deg(-12), 12);
  });

  it('lands exactly on the desired heading once within one step', () => {
    expect(turnToward(deg(175), deg(-178), deg(12))).toBe(deg(-178));
  });
});

describe('lerpAngle', () => {
  it('interpolates the short way across the wrap', () => {
    expect(lerpAngle(deg(170), deg(-170), 0.5)).toBeCloseTo(deg(180), 12);
    expect(lerpAngle(deg(170), deg(-170), 0)).toBeCloseTo(deg(170), 12);
  });
});

import { describe, expect, it } from 'vitest';
import type { TimedEffect } from '../components.ts';
import { applyStatus, endStatus, inactiveStatus, isActive } from './status.ts';

describe('applyStatus', () => {
  it('starts an inactive slot with the given time and strength', () => {
    const slot = inactiveStatus();
    expect(isActive(slot, 1)).toBe(false);
    applyStatus(slot, 241, 16);
    expect(slot).toEqual({ untilTick: 241, strength: 16 });
    expect(isActive(slot, 240)).toBe(true);
    expect(isActive(slot, 241)).toBe(false);
  });

  it('refreshes to the larger time and the larger strength, each on its own, and never stacks', () => {
    const slot: TimedEffect = { untilTick: 200, strength: 16 };
    applyStatus(slot, 150, 30);
    expect(slot).toEqual({ untilTick: 200, strength: 30 });
    applyStatus(slot, 300, 10);
    expect(slot).toEqual({ untilTick: 300, strength: 30 });
    applyStatus(slot, 300, 30);
    expect(slot).toEqual({ untilTick: 300, strength: 30 });
  });

  it('ends a slot at the given tick, and never extends one', () => {
    const slot: TimedEffect = { untilTick: 200, strength: 16 };
    endStatus(slot, 50);
    expect(isActive(slot, 50)).toBe(false);
    expect(slot.untilTick).toBe(50);
    endStatus(slot, 80);
    expect(slot.untilTick).toBe(50);
  });
});

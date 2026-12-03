import { describe, expect, it } from 'vitest';
import { createLeakPings, MAX_PINGS, PING_SECONDS, type PingView } from './minimap-pings.ts';

const view = (): PingView => ({ x: 0, y: 0, progress: 0 });

describe('createLeakPings', () => {
  it('starts a ping at the leak’s point, at the start of its life', () => {
    const pings = createLeakPings();
    pings.add(59.5, 12.25, 100);
    expect(pings.count).toBe(1);
    expect(pings.read(0, 100, view())).toEqual({ x: 59.5, y: 12.25, progress: 0 });
  });

  it('ages a ping by real time and drops it once its lifetime has passed', () => {
    const pings = createLeakPings();
    pings.add(1, 2, 100);
    pings.prune(100 + PING_SECONDS / 2);
    expect(pings.count).toBe(1);
    expect(pings.read(0, 100 + PING_SECONDS / 2, view()).progress).toBeCloseTo(0.5, 9);
    pings.prune(100 + PING_SECONDS);
    expect(pings.count).toBe(0);
  });

  it('drops only the expired pings, keeping the rest in order', () => {
    const pings = createLeakPings();
    pings.add(1, 1, 100);
    pings.add(2, 2, 100.5);
    pings.add(3, 3, 101);
    pings.prune(100 + PING_SECONDS + 0.1);
    expect(pings.count).toBe(2);
    expect(pings.read(0, 102, view()).x).toBe(2);
    expect(pings.read(1, 102, view()).x).toBe(3);
  });

  it('replaces the oldest ping when full', () => {
    const pings = createLeakPings();
    for (let i = 0; i < MAX_PINGS + 3; i++) pings.add(i, 0, 100);
    expect(pings.count).toBe(MAX_PINGS);
    expect(pings.read(0, 100, view()).x).toBe(3);
    expect(pings.read(MAX_PINGS - 1, 100, view()).x).toBe(MAX_PINGS + 2);
  });

  it('starts empty again after clear', () => {
    const pings = createLeakPings();
    pings.add(1, 1, 100);
    pings.clear();
    expect(pings.count).toBe(0);
  });
});

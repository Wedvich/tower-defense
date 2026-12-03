import { describe, expect, it } from 'vitest';
import { createMinimapPings, MAX_PINGS, PING_KINDS, PING_SECONDS, type PingView } from './minimap-pings.ts';

const view = (): PingView => ({ x: 0, y: 0, progress: 0, kind: PING_KINDS.lane });
const { lane, eruption } = PING_KINDS;

describe('createMinimapPings', () => {
  it('starts a ping at its point, with its kind, at the start of its life', () => {
    const pings = createMinimapPings();
    pings.add(eruption, 30.5, 30.5, 100);
    pings.add(lane, 59.5, 12.25, 100);
    expect(pings.count).toBe(2);
    expect(pings.read(0, 100, view())).toEqual({ x: 30.5, y: 30.5, progress: 0, kind: eruption });
    expect(pings.read(1, 100, view())).toEqual({ x: 59.5, y: 12.25, progress: 0, kind: lane });
  });

  it('counts live pings per kind', () => {
    const pings = createMinimapPings();
    expect(pings.countOf(lane)).toBe(0);
    expect(pings.countOf(eruption)).toBe(0);
    pings.add(lane, 1, 1, 100);
    pings.add(eruption, 2, 2, 100);
    pings.add(lane, 3, 3, 100);
    expect(pings.countOf(lane)).toBe(2);
    expect(pings.countOf(eruption)).toBe(1);
  });

  it('ages a ping by real time and drops it once its lifetime has passed', () => {
    const pings = createMinimapPings();
    pings.add(lane, 1, 2, 100);
    pings.prune(100 + PING_SECONDS / 2);
    expect(pings.count).toBe(1);
    expect(pings.read(0, 100 + PING_SECONDS / 2, view()).progress).toBeCloseTo(0.5, 9);
    pings.prune(100 + PING_SECONDS);
    expect(pings.count).toBe(0);
  });

  it('drops only the expired pings, keeping the rest in order with their kinds', () => {
    const pings = createMinimapPings();
    pings.add(lane, 1, 1, 100);
    pings.add(eruption, 2, 2, 100.5);
    pings.add(lane, 3, 3, 101);
    pings.prune(100 + PING_SECONDS + 0.1);
    expect(pings.count).toBe(2);
    expect(pings.read(0, 102, view())).toMatchObject({ x: 2, kind: eruption });
    expect(pings.read(1, 102, view())).toMatchObject({ x: 3, kind: lane });
    expect(pings.countOf(lane)).toBe(1);
    expect(pings.countOf(eruption)).toBe(1);
  });

  it('replaces the oldest ping when full, and its kind’s count with it', () => {
    const pings = createMinimapPings();
    pings.add(eruption, -1, 0, 100);
    for (let i = 0; i < MAX_PINGS; i++) pings.add(lane, i, 0, 100);
    expect(pings.count).toBe(MAX_PINGS);
    expect(pings.countOf(eruption)).toBe(0);
    expect(pings.countOf(lane)).toBe(MAX_PINGS);
    expect(pings.read(0, 100, view()).x).toBe(0);
    expect(pings.read(MAX_PINGS - 1, 100, view()).x).toBe(MAX_PINGS - 1);
  });

  it('starts empty again after clear', () => {
    const pings = createMinimapPings();
    pings.add(lane, 1, 1, 100);
    pings.add(eruption, 1, 1, 100);
    pings.clear();
    expect(pings.count).toBe(0);
    expect(pings.countOf(lane)).toBe(0);
    expect(pings.countOf(eruption)).toBe(0);
  });
});

import { describe, expect, it } from 'vitest';
import { FogLayer, FogReveal } from '../../../src/render/fog.ts';
import { HAS_FOG, startFogTimer } from './fog.ts';
import * as noFog from './no-fog.ts';

const MAP = 60;
/** `FIRST_MAP`'s shape: 3×3 regions of 20 tiles, the start region unlocked. */
/** A prototype's own method, by descriptor: what the timer replaces and puts back. */
const method = (proto, name) => Object.getOwnPropertyDescriptor(proto, name)?.value;

const regions = Array.from({ length: 9 }, (_, i) => ({ x: (i % 3) * 20, y: Math.floor(i / 3) * 20, size: 20, clear: i === 4 ? 1 : 0 }));

describe('startFogTimer', () => {
  it("times the fog layer's and the reveal's calls until stopped, then puts their methods back", () => {
    const before = [method(FogLayer.prototype, 'cover'), method(FogLayer.prototype, 'update'), method(FogReveal.prototype, 'handle')];
    const timer = startFogTimer();
    expect(timer).toBeDefined();
    expect(method(FogLayer.prototype, 'cover')).not.toBe(before[0]);
    const layer = new FogLayer();
    const reveal = new FogReveal();
    try {
      reveal.handle([]);
      layer.update(MAP, MAP, regions);
      layer.beginPresence();
      // Inside the start region and deep in a locked one: the wrapped methods still return what they did.
      expect(layer.cover(30, 30)).toBe(0);
      expect(layer.cover(5, 5)).toBe(1);
      layer.hidden(5, 5);
      layer.endPresence();
      const spent = timer?.take();
      expect(spent?.calls).toBe(7);
      expect(spent?.ms).toBeGreaterThan(0);
      expect(timer?.take()).toEqual({ ms: 0, calls: 0 });
    } finally {
      timer?.stop();
      layer.dispose();
    }
    expect([method(FogLayer.prototype, 'cover'), method(FogLayer.prototype, 'update'), method(FogReveal.prototype, 'handle')]).toEqual(before);
  });

  it('records no fog on a base without one', () => {
    expect(HAS_FOG).toBe(true);
    expect(noFog.HAS_FOG).toBe(false);
    expect(noFog.startFogTimer()).toBeUndefined();
  });
});

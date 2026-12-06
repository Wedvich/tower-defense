import { describe, expect, it } from 'vitest';
import { FogLayer, FogReveal } from '../../../src/render/fog.ts';
import { HAS_FOG, LAYER_METHODS, REVEAL_METHODS, startFogTimer, timeMethod, wrapperOverheadMs } from './fog.ts';
import * as noFog from './no-fog.ts';

const MAP = 60;
/** A prototype's own method, by descriptor: what the timer replaces and puts back. */
const method = (proto, name) => Object.getOwnPropertyDescriptor(proto, name)?.value;
/** A prototype's own methods, getters and setters left out. */
const methods = (proto) => Object.getOwnPropertyNames(proto).filter((name) => typeof method(proto, name) === 'function');

/** `FIRST_MAP`'s shape: 3×3 regions of 20 tiles, the start region unlocked. */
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
      expect(timer?.overheadMs).toBeGreaterThan(0);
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

  it('times every per-frame method of the fog layer and the reveal', () => {
    // Set up once or torn down, not per frame; or private and called only from inside a timed method (`update`).
    // A new method outside these is one the timer would miss: time it, or add it here if it is either.
    const untimed = new Set(['constructor', 'reset', 'dispose', 'resizePresence', 'clearMeshes']);
    expect(methods(FogLayer.prototype).filter((name) => !untimed.has(name)).sort()).toEqual([...LAYER_METHODS].sort());
    expect(methods(FogReveal.prototype).filter((name) => !untimed.has(name)).sort()).toEqual([...REVEAL_METHODS].sort());
  });

  it('puts back the methods it wrapped when a later one is missing', () => {
    const before = method(FogLayer.prototype, 'update');
    // A method moved off the prototype, as a refactor to a base class or an accessor would.
    const descriptor = Object.getOwnPropertyDescriptor(FogReveal.prototype, 'handle');
    delete FogReveal.prototype.handle;
    try {
      expect(() => startFogTimer()).toThrow(/moved handle/);
      expect(method(FogLayer.prototype, 'update')).toBe(before);
    } finally {
      if (descriptor !== undefined) Object.defineProperty(FogReveal.prototype, 'handle', descriptor);
    }
  });

  it('refuses to start while another timer is still on', () => {
    const first = startFogTimer();
    try {
      expect(() => startFogTimer()).toThrow(/wasn't stopped/);
    } finally {
      first?.stop();
    }
    startFogTimer()?.stop();
  });

  it('nets the timer out of a wrapped no-op', () => {
    class Noop {
      run() {}
    }
    const overheadMs = wrapperOverheadMs();
    const spent = { ms: 0, calls: 0 };
    const undo = timeMethod(Noop.prototype, 'run', spent);
    try {
      const noop = new Noop();
      // Median of several batches, as the calibration takes it, so one GC or interrupt doesn't decide the test.
      const net = Array.from({ length: 9 }, () => {
        spent.ms = 0;
        spent.calls = 0;
        for (let i = 0; i < 20_000; i++) noop.run();
        return spent.ms / spent.calls - overheadMs;
      }).sort((a, b) => a - b)[4];
      expect(overheadMs).toBeGreaterThan(0);
      // Raw, the no-op reads `overheadMs` a call; net, well under half of it.
      expect(Math.abs(net)).toBeLessThan(overheadMs / 2);
    } finally {
      undo();
    }
  });

  it('records no fog on a base without one', () => {
    expect(HAS_FOG).toBe(true);
    expect(noFog.HAS_FOG).toBe(false);
    expect(noFog.startFogTimer()).toBeUndefined();
  });
});

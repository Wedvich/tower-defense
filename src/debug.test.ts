import { afterEach, describe, expect, it, vi } from 'vitest';
import { installDebugApi } from './debug.ts';
import { createGameSession } from './session.ts';
import { selectClock } from './sim/index.ts';

describe('installDebugApi', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('acts on the new world after restart', () => {
    vi.stubGlobal('window', {});
    const session = createGameSession({ chooseSeed: () => 1 });
    const api = installDebugApi(session);
    api.step(5);
    const old = api.world;

    api.restart();
    api.step(2);

    expect(api.world).toBe(session.world);
    expect(api.world).not.toBe(old);
    expect(api.hud().tick).toBe(2);
    expect(selectClock(old).tick).toBe(5);
  });
});

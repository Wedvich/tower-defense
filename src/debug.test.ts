import { afterEach, describe, expect, it, vi } from 'vitest';
import { installDebugApi } from './debug.ts';
import { createGameSession } from './session.ts';
import { Selectable, enqueueCommand, selectClock, step } from './sim/index.ts';

const options = { project: (x: number, y: number) => ({ clientX: x * 10, clientY: y * 100 }) };

describe('installDebugApi', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('acts on the new world after restart', () => {
    vi.stubGlobal('window', {});
    const session = createGameSession({ chooseSeed: () => 1 });
    const api = installDebugApi(session, options);
    api.step(5);
    const old = api.world;

    api.restart();
    api.step(2);

    expect(api.world).toBe(session.world);
    expect(api.world).not.toBe(old);
    expect(api.hud().tick).toBe(2);
    expect(selectClock(old).tick).toBe(5);
  });

  it('runs one tick on pause, none on resume, and exactly n ticks per step while paused', () => {
    vi.stubGlobal('window', {});
    const api = installDebugApi(createGameSession({ chooseSeed: () => 1 }), options);

    api.pause();
    expect(api.hud()).toMatchObject({ tick: 1, paused: true });
    api.pause();
    expect(api.hud().tick).toBe(1);

    api.step(1);
    api.step(5);
    expect(api.hud()).toMatchObject({ tick: 7, paused: true });

    api.resume();
    expect(api.hud()).toMatchObject({ tick: 7, paused: false });
  });

  it('passes screenOf to project and reads the selection of the current world', () => {
    vi.stubGlobal('window', {});
    const api = installDebugApi(createGameSession({ chooseSeed: () => 1 }), options);
    expect(api.screenOf(6.5, 2)).toEqual({ clientX: 65, clientY: 200 });

    expect(api.selection()).toBeNull();
    const [tower] = [...api.world.query(Selectable)].map(([entity]) => entity);
    if (tower === undefined) throw new Error('no Selectable tower');
    enqueueCommand(api.world, { type: 'select', entity: tower });
    api.step(1);
    expect(api.selection()).toMatchObject({ entity: tower, x: 6.5, y: 6.5 });

    api.restart();
    expect(api.selection()).toBeNull();
  });

  it('reads the build state, pending tower included, of the current world', () => {
    vi.stubGlobal('window', {});
    const api = installDebugApi(createGameSession({ chooseSeed: () => 1 }), options);
    expect(api.build()).toMatchObject({ towersLeft: 1, assetId: 'tower.basic', pending: null });

    api.pause();
    enqueueCommand(api.world, { type: 'placeTower', x: 5, y: 3 });
    step(api.world);
    expect(api.build()).toMatchObject({ towersLeft: 0, pending: { tile: { x: 5, y: 3 } } });

    api.restart();
    expect(api.build()).toMatchObject({ towersLeft: 1, pending: null });
  });
});

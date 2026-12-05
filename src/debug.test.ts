import { afterEach, describe, expect, it, vi } from 'vitest';
import { createFixedCamera } from './cameraHolder.ts';
import { installDebugApi, type DebugOptions } from './debug.ts';
import { createGameSession } from './session.ts';
import {
  Selectable,
  createWorld,
  enqueueCommand,
  selectClock,
  selectEvents,
  selectMap,
  setupGame,
  step,
  type GameEvent,
  type MapRegion,
  type WorldReader,
} from './sim/index.ts';

const options: DebugOptions = {
  project: (x, y) => ({ clientX: x * 10, clientY: y * 100 }),
  camera: createFixedCamera({ center: { x: 0, y: 0 }, zoom: 1 }),
  nextFrame: () => Promise.resolve(),
  siteMarkers: () => [],
};

/** The events of a fresh seed-1 game's first `n` ticks, unpaused, in order. */
function eventsOfTicks(n: number): GameEvent[] {
  const world = createWorld({ seed: 1 });
  setupGame(world);
  const events: GameEvent[] = [];
  for (let i = 0; i < n; i++) {
    step(world);
    events.push(...selectEvents(world));
  }
  return events;
}

/** The start region's core: the old 16×13 field's place on the map since #285. */
function startCore(world: WorldReader): MapRegion {
  const { regions, start } = selectMap(world);
  const core = regions[start]?.core;
  if (core === undefined) throw new Error('no start region');
  return core;
}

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

  it('hands the next frame the events of every tick step runs, unpaused', () => {
    vi.stubGlobal('window', {});
    const session = createGameSession({ chooseSeed: () => 1 });
    const api = installDebugApi(session, options);

    api.step(500);
    api.step(500);

    expect(session.frame(0).events).toEqual(eventsOfTicks(1000));
    expect(session.frame(0).events).toEqual([]);
  });

  it('hands the next frame the events of every tick step runs while paused, and stays paused', () => {
    vi.stubGlobal('window', {});
    const session = createGameSession({ chooseSeed: () => 1 });
    const api = installDebugApi(session, options);

    api.pause();
    api.step(1000);
    const { events } = session.frame(1);

    expect(api.hud()).toMatchObject({ tick: 1001, paused: true });
    const gameplay = events.filter((event) => event.type !== 'pauseChanged');
    expect(gameplay).toEqual(eventsOfTicks(1001));
    expect(events.filter((event) => event.type === 'pauseChanged').map((event) => event.paused)).toEqual([true, false, true]);
    const order = events.map((event) => event.tick);
    expect(order).toEqual(order.toSorted((a, b) => a - b));
    expect(session.frame(1).events).toEqual([]);
  });

  it('drops the old world\'s pending stepped events on restart', () => {
    vi.stubGlobal('window', {});
    const session = createGameSession({ chooseSeed: () => 1 });
    const api = installDebugApi(session, options);

    api.step(100);
    session.restart();
    api.step(2);

    expect(session.frame(0).events).toEqual(eventsOfTicks(2));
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
    const core = startCore(api.world);
    expect(api.selection()).toMatchObject({ entity: tower, x: core.x + 1.5, y: core.y + 10.5 });

    api.restart();
    expect(api.selection()).toBeNull();
  });

  it('reads the build state, pending tower included, of the current world', () => {
    vi.stubGlobal('window', {});
    const api = installDebugApi(createGameSession({ chooseSeed: () => 1 }), options);
    expect(api.build()).toMatchObject({ towersLeft: 1, assetId: 'tower.basic', pending: null });

    api.pause();
    const core = startCore(api.world);
    const tile = { x: core.x + 5, y: core.y + 5 };
    enqueueCommand(api.world, { type: 'placeTower', ...tile });
    step(api.world);
    expect(api.build()).toMatchObject({ towersLeft: 0, pending: { tile } });

    api.restart();
    expect(api.build()).toMatchObject({ towersLeft: 1, pending: null });
  });

  it('moves the camera with lookAt, keeping the zoom unless given, and resolves on the next drawn frame', async () => {
    vi.stubGlobal('window', {});
    let draw = (): void => {};
    const camera = createFixedCamera({ center: { x: 30, y: 30 }, zoom: 1 });
    const api = installDebugApi(createGameSession({ chooseSeed: () => 1 }), {
      ...options,
      camera,
      nextFrame: () => new Promise((resolve) => (draw = resolve)),
    });
    expect(api.camera()).toEqual({ center: { x: 30, y: 30 }, zoom: 1 });

    let settled = false;
    const looked = api.lookAt(12, 45.5).then(() => (settled = true));
    expect(api.camera()).toEqual({ center: { x: 12, y: 45.5 }, zoom: 1 });
    await Promise.resolve();
    expect(settled).toBe(false);
    draw();
    await looked;
    expect(settled).toBe(true);

    const zoomed = api.lookAt(5, 6, 2);
    draw();
    await zoomed;
    expect(api.camera()).toEqual({ center: { x: 5, y: 6 }, zoom: 2 });
  });

  it("reports the tiles render drew site markers at, as copies the caller can't write back through", () => {
    vi.stubGlobal('window', {});
    const drawn = [
      { x: 3, y: 4 },
      { x: 7, y: 1 },
    ];
    const api = installDebugApi(createGameSession({ chooseSeed: () => 1 }), { ...options, siteMarkers: () => drawn });

    const reported = api.siteMarkers();

    expect(reported).toEqual(drawn);
    expect(reported[0]).not.toBe(drawn[0]);
  });
});

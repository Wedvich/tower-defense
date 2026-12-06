// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createWorld,
  enqueueCommand,
  inFog,
  MINIMAP_DOT_KINDS,
  selectEvents,
  selectHud,
  selectMap,
  selectMinimapDots,
  selectRegions,
  setupGame,
  step,
  type GameEvent,
  type Point,
  type World,
} from '../sim/index.ts';
import { LANE_OPENED_SECONDS } from './lane-opened.ts';
import { MAX_PINGS, PING_SECONDS } from './minimap-pings.ts';
import { createMinimap, minimapProjection, type Minimap, type MutablePoint } from './minimap.ts';

/** True isometric, as the view uses. */
const PITCH = Math.atan(1 / Math.SQRT2);
const MAP = 60;

describe('minimapProjection', () => {
  const projection = minimapProjection(MAP, MAP, PITCH, 180);
  const at = (x: number, y: number): MutablePoint => projection.toMinimap(x, y, { x: 0, y: 0 });

  it.each([
    ['top-left corner', 0.5, 0.5],
    ['top-right corner', MAP - 0.5, 0.5],
    ['bottom-left corner', 0.5, MAP - 0.5],
    ['bottom-right corner', MAP - 0.5, MAP - 0.5],
    ['centre', MAP / 2, MAP / 2],
  ])('maps the %s tile to a minimap pixel and back to the same tile', (_, x, y) => {
    const pixel = at(x, y);
    const back = projection.toTile(pixel.x, pixel.y, { x: 0, y: 0 });
    expect(back.x).toBeCloseTo(x, 9);
    expect(back.y).toBeCloseTo(y, 9);
  });

  it('draws the map as a diamond turned as on screen, filling the width inside the inset', () => {
    const top = at(0, 0);
    const right = at(MAP, 0);
    const bottom = at(MAP, MAP);
    const left = at(0, MAP);
    // (0, 0) is the far corner, so it's on top; +x runs down to the right, +y down to the left.
    expect(top.x).toBeCloseTo(projection.width / 2, 9);
    expect(bottom.x).toBeCloseTo(projection.width / 2, 9);
    expect(left.y).toBeCloseTo(right.y, 9);
    expect(top.y).toBeLessThan(left.y);
    expect(bottom.y).toBeGreaterThan(left.y);
    expect(left.x).toBeGreaterThan(0);
    expect(right.x).toBeLessThan(projection.width);
    expect(right.x - left.x).toBeCloseTo(projection.width - 2 * left.x, 9);
    expect(bottom.y - top.y).toBeLessThan(projection.height);
  });

  it('squashes the height by sin(pitch)', () => {
    const top = at(0, 0);
    const bottom = at(MAP, MAP);
    const left = at(0, MAP);
    const right = at(MAP, 0);
    expect((bottom.y - top.y) / (right.x - left.x)).toBeCloseTo(Math.sin(PITCH), 9);
  });

  it('agrees with its own canvas transform', () => {
    const [a, b, c, d, e, f] = projection.transform;
    const x = 17.25;
    const y = 41.5;
    const pixel = at(x, y);
    expect(a * x + c * y + e).toBeCloseTo(pixel.x, 9);
    expect(b * x + d * y + f).toBeCloseTo(pixel.y, 9);
  });

  it('handles a map that isn’t square', () => {
    const wide = minimapProjection(40, 20, PITCH, 120);
    for (const [x, y] of [[0, 0], [40, 0], [0, 20], [40, 20], [20, 10]] as const) {
      const pixel = wide.toMinimap(x, y, { x: 0, y: 0 });
      expect(pixel.x).toBeGreaterThanOrEqual(0);
      expect(pixel.x).toBeLessThanOrEqual(wide.width);
      expect(pixel.y).toBeGreaterThanOrEqual(0);
      expect(pixel.y).toBeLessThanOrEqual(wide.height);
      const back = wide.toTile(pixel.x, pixel.y, { x: 0, y: 0 });
      expect(back.x).toBeCloseTo(x, 9);
      expect(back.y).toBeCloseTo(y, 9);
    }
  });
});

describe('createMinimap pointer input', () => {
  const RECT = { left: 16, top: 600, width: 180 };
  let minimap: Minimap | null = null;
  afterEach(() => {
    minimap?.dispose();
    minimap = null;
  });

  function mount(): { readonly canvas: HTMLCanvasElement; readonly looked: Point[]; readonly root: HTMLElement } {
    const root = document.createElement('div');
    document.body.append(root);
    const looked: Point[] = [];
    minimap = createMinimap(root, {
      groundAt: () => null,
      lookAt: (point) => looked.push({ x: point.x, y: point.y }),
      viewport: () => ({ left: 0, top: 0, width: 1280, height: 720 }),
      pitch: PITCH,
    });
    const canvas = minimap.element;
    // happy-dom does no layout.
    canvas.getBoundingClientRect = () => new DOMRect(RECT.left, RECT.top, RECT.width, 110);
    canvas.setPointerCapture = () => undefined;
    return { canvas, looked, root };
  }

  /** The client point over `tile` on the mounted minimap. */
  function clientOf(tile: Point): { readonly clientX: number; readonly clientY: number } {
    const world = createWorld({ seed: 1 });
    setupGame(world);
    const { width, height } = selectMap(world);
    const pixel = minimapProjection(width, height, PITCH, RECT.width).toMinimap(tile.x, tile.y, { x: 0, y: 0 });
    return { clientX: RECT.left + pixel.x, clientY: RECT.top + pixel.y };
  }

  function mountWithWorld(): ReturnType<typeof mount> {
    const mounted = mount();
    const world = createWorld({ seed: 1 });
    setupGame(world);
    minimap?.update(world, { events: [], realTime: 0 });
    return mounted;
  }

  function pointer(canvas: HTMLCanvasElement, type: string, tile: Point, button = 0): void {
    canvas.dispatchEvent(new PointerEvent(type, { button, ...clientOf(tile), bubbles: true }));
  }

  it('is an interactive canvas', () => {
    const { canvas } = mount();
    expect(canvas.classList.contains('ui-interactive')).toBe(true);
    expect(canvas.tagName).toBe('CANVAS');
  });

  it('looks at the tile under a click', () => {
    const { canvas, looked } = mountWithWorld();
    pointer(canvas, 'pointerdown', { x: 12, y: 40 });
    expect(looked).toHaveLength(1);
    expect(looked[0]?.x).toBeCloseTo(12, 6);
    expect(looked[0]?.y).toBeCloseTo(40, 6);
  });

  it('follows a drag until the button goes up, and keeps its moves from the window', () => {
    const { canvas, looked } = mountWithWorld();
    const seen: string[] = [];
    const record = (event: Event): void => {
      seen.push(event.type);
    };
    window.addEventListener('pointermove', record);
    try {
      pointer(canvas, 'pointermove', { x: 5, y: 5 });
      expect(seen).toEqual(['pointermove']);
      pointer(canvas, 'pointerdown', { x: 30, y: 30 });
      pointer(canvas, 'pointermove', { x: 31, y: 29 });
      pointer(canvas, 'pointermove', { x: 50, y: 10 });
      pointer(canvas, 'pointerup', { x: 50, y: 10 });
      pointer(canvas, 'pointermove', { x: 1, y: 1 });
    } finally {
      window.removeEventListener('pointermove', record);
    }
    expect(looked.map(({ x, y }) => [Math.round(x), Math.round(y)])).toEqual([
      [30, 30],
      [31, 29],
      [50, 10],
    ]);
    // Only the hovers outside a drag reach the window's edge scroll.
    expect(seen).toEqual(['pointermove', 'pointermove']);
  });

  it('ignores other buttons, and moves without a press', () => {
    const { canvas, looked } = mountWithWorld();
    pointer(canvas, 'pointerdown', { x: 30, y: 30 }, 1);
    pointer(canvas, 'pointerdown', { x: 30, y: 30 }, 2);
    pointer(canvas, 'pointermove', { x: 20, y: 20 });
    expect(looked).toEqual([]);
  });

  it('looks nowhere before it has a world', () => {
    const { canvas, looked } = mount();
    pointer(canvas, 'pointerdown', { x: 30, y: 30 });
    expect(looked).toEqual([]);
  });

  it('removes its canvas on dispose', () => {
    const { canvas, root } = mount();
    minimap?.dispose();
    minimap = null;
    expect(root.contains(canvas)).toBe(false);
  });
});

describe('createMinimap pings', () => {
  let minimap: Minimap | null = null;
  afterEach(() => {
    minimap?.dispose();
    minimap = null;
  });

  const leak = (x: number, y: number): GameEvent => ({
    type: 'enemyLeaked',
    entity: 1,
    x,
    y,
    assetId: 'enemy.grunt',
    fill: 1,
    tick: 1,
  });
  const laneOpened = (x: number, y: number): GameEvent => ({ type: 'laneOpened', lane: 1, x, y, tick: 1 });
  const erupted = (x: number, y: number): GameEvent => ({
    type: 'volcanoErupted',
    eruption: 1,
    threshold: 20,
    x,
    y,
    tick: 1,
  });

  interface Counts {
    readonly all: string;
    readonly lane: string;
    readonly eruption: string;
  }

  /** Mounts a minimap on a seed-1 world; the returned function draws a frame and reads its live ping counts. */
  function mount(): (events: readonly GameEvent[], realTime: number) => Counts {
    const created = createMinimap(document.createElement('div'), {
      groundAt: () => null,
      lookAt: () => undefined,
      viewport: () => ({ left: 0, top: 0, width: 1280, height: 720 }),
      pitch: PITCH,
    });
    minimap = created;
    const world = createWorld({ seed: 1 });
    setupGame(world);
    return (events, realTime) => {
      created.update(world, { events, realTime });
      const { dataset } = created.element;
      return { all: dataset['pings'] ?? '', lane: dataset['pingsLane'] ?? '', eruption: dataset['pingsEruption'] ?? '' };
    };
  }

  it('counts no pings of any kind before anything happens', () => {
    const pings = mount();
    expect(pings([], 0)).toEqual({ all: '0', lane: '0', eruption: '0' });
  });

  it('pings each new lane and each eruption by kind, and ignores leaks and other events', () => {
    const pings = mount();
    const other: GameEvent = { type: 'enemyKilled', entity: 2, x: 3, y: 4, bounty: 1, tick: 1 };
    const events = [leak(30, 28), laneOpened(5, 30), other, erupted(30.5, 30.5), leak(30, 33), laneOpened(30, 55)];
    expect(pings(events, 10)).toEqual({ all: '3', lane: '2', eruption: '1' });
  });

  it('never pings a leak', () => {
    const pings = mount();
    expect(pings([leak(30, 28), leak(30, 33)], 10)).toEqual({ all: '0', lane: '0', eruption: '0' });
  });

  it('keeps a ping for its lifetime of real time, then drops it', () => {
    const pings = mount();
    pings([laneOpened(0, 30)], 10);
    expect(pings([], 10 + PING_SECONDS / 2).all).toBe('1');
    expect(pings([erupted(30.5, 30.5)], 10 + PING_SECONDS - 0.01)).toEqual({ all: '2', lane: '1', eruption: '1' });
    expect(pings([], 10 + PING_SECONDS)).toEqual({ all: '1', lane: '0', eruption: '1' });
    expect(pings([], 10 + 2 * PING_SECONDS)).toEqual({ all: '0', lane: '0', eruption: '0' });
  });

  it('caps live pings however many start at once', () => {
    const pings = mount();
    const burst = Array.from({ length: MAX_PINGS + 10 }, (_, i) => (i % 2 === 0 ? laneOpened(i, 0) : erupted(i, 0)));
    expect(pings(burst, 10)).toEqual({ all: String(MAX_PINGS), lane: String(MAX_PINGS / 2), eruption: String(MAX_PINGS / 2) });
  });
});

/** One call on a recorded 2D context: which canvas, the method, its arguments and the fill style and alpha it ran with. */
interface Call {
  readonly canvas: HTMLCanvasElement;
  readonly method: string;
  readonly args: readonly unknown[];
  readonly fillStyle: unknown;
  readonly globalAlpha: unknown;
}

/**
 * happy-dom has no 2D context: for the calling `describe`, records every call on every canvas instead, in the order a
 * browser would draw them, into the returned list, which each test starts empty.
 */
function recordCanvasCalls(): Call[] {
  const original = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, 'getContext');
  const calls: Call[] = [];

  function recordingContext(canvas: HTMLCanvasElement): Record<string | symbol, unknown> {
    return new Proxy<Record<string | symbol, unknown>>(
      {},
      {
        get(target, key) {
          if (key in target) return target[key];
          return (...args: unknown[]) => {
            calls.push({
              canvas,
              method: String(key),
              args,
              fillStyle: target['fillStyle'],
              globalAlpha: target['globalAlpha'] ?? 1,
            });
          };
        },
        set(target, key, value) {
          target[key] = value;
          return true;
        },
      },
    );
  }

  beforeEach(() => {
    document.body.replaceChildren();
    calls.length = 0;
    Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
      configurable: true,
      value(this: HTMLCanvasElement) {
        return recordingContext(this);
      },
    });
  });
  afterEach(() => {
    if (original !== undefined) Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', original);
  });
  return calls;
}

/** The calls of the last frame on the minimap's own canvas, from its clear. */
function lastFrame(calls: readonly Call[], canvas: HTMLCanvasElement): Call[] {
  const own = calls.filter((call) => call.canvas === canvas);
  return own.slice(own.map((call) => call.method).lastIndexOf('clearRect'));
}

function newWorld(): World {
  const world = createWorld({ seed: 1 });
  setupGame(world);
  return world;
}

describe('createMinimap fog layer', () => {
  const ENEMY = '#ff4a3d';
  const FOG = 'rgb(40 44 56 / 0.8)';
  const calls = recordCanvasCalls();
  let minimap: Minimap | null = null;

  afterEach(() => {
    minimap?.dispose();
    minimap = null;
  });

  function mount(world: World): HTMLCanvasElement {
    const root = document.createElement('div');
    document.body.append(root);
    minimap = createMinimap(root, {
      groundAt: () => null,
      lookAt: () => undefined,
      viewport: () => ({ left: 0, top: 0, width: 1280, height: 720 }),
      pitch: PITCH,
    });
    const canvas = minimap.element;
    canvas.style.setProperty('--minimap-enemy', ENEMY);
    canvas.style.setProperty('--minimap-fog', FOG);
    canvas.getBoundingClientRect = () => new DOMRect(0, 0, 180, 110);
    minimap.update(world, { events: [], realTime: 0 });
    return canvas;
  }

  /** A seed-1 game stepped until an enemy walks in a locked region; every lane spawns outside the start region. */
  function worldWithEnemyInFog(): World {
    const world = newWorld();
    const dots: number[] = [];
    for (let ticks = 0; ticks < 60 * 60; ticks++) {
      step(world);
      const count = selectMinimapDots(world, dots);
      for (let i = 0; i < count * 3; i += 3) {
        const at = { x: dots[i] ?? 0, y: dots[i + 1] ?? 0 };
        if (dots[i + 2] === MINIMAP_DOT_KINDS.enemy && inFog(world, at)) return world;
      }
    }
    throw new Error('no enemy in the fog within a minute');
  }

  const fogFills = (): Call[] => calls.filter((call) => call.method === 'fillRect' && call.fillStyle === FOG);
  const images = (canvas: HTMLCanvasElement): unknown[] =>
    lastFrame(calls, canvas)
      .filter((call) => call.method === 'drawImage')
      .map((call) => call.args[0]);

  it('fills each locked region in the fog colour, and counts them in data-fog-regions', () => {
    const world = newWorld();
    const canvas = mount(world);
    const locked = selectRegions(world).filter((region) => !region.unlocked);
    expect(locked.length).toBeGreaterThan(0);
    expect(fogFills().map((call) => call.args)).toEqual(locked.map(({ x, y, size }) => [x, y, size, size]));
    expect(canvas.dataset['fogRegions']).toBe(String(locked.length));
  });

  it('draws terrain, then the fog over it, then an enemy in the fog as the same red dot on top', () => {
    const canvas = mount(worldWithEnemyInFog());
    const fog = fogFills()[0]?.canvas;
    expect(fog).toBeDefined();
    // The fog is blended into the terrain image, after its tiles, so the frame draws one opaque image.
    const terrainCalls = calls.filter((call) => call.canvas === fog);
    const firstFog = terrainCalls.findIndex((call) => call.fillStyle === FOG);
    expect(firstFog).toBeGreaterThan(0);
    expect(terrainCalls.slice(firstFog).every((call) => call.fillStyle === FOG)).toBe(true);
    expect(images(canvas)).toContain(fog);

    const frame = lastFrame(calls, canvas);
    const fogAt = frame.findIndex((call) => call.method === 'drawImage' && call.args[0] === fog);
    const enemyDots = frame.flatMap((call, index) => (call.method === 'fillRect' && call.fillStyle === ENEMY ? [index] : []));
    expect(enemyDots.length).toBeGreaterThan(0);
    for (const index of enemyDots) expect(index).toBeGreaterThan(fogAt);
  });

  it('redraws the fog only when a region unlocks, without the unlocked one', () => {
    const world = newWorld();
    const canvas = mount(world);
    const before = fogFills().length;
    minimap?.update(world, { events: [], realTime: 0.1 });
    expect(fogFills()).toHaveLength(before);

    const unlocked = unlockARegion(world);
    minimap?.update(world, { events: unlocked, realTime: 0.2 });
    expect(canvas.dataset['fogRegions']).toBe(String(before - 1));
    expect(fogFills()).toHaveLength(before + before - 1);
    // The frame draws the redrawn image, not the one with the unlocked region still fogged.
    expect(images(canvas)).toContain(fogFills().at(-1)?.canvas);
  });

  it('draws the fog again on a new world, whose regions are locked again', () => {
    const world = newWorld();
    const canvas = mount(world);
    const locked = canvas.dataset['fogRegions'];
    minimap?.update(world, { events: unlockARegion(world), realTime: 0.1 });
    expect(canvas.dataset['fogRegions']).not.toBe(locked);
    minimap?.update(newWorld(), { events: [], realTime: 0.2 });
    expect(canvas.dataset['fogRegions']).toBe(locked);
    expect(images(canvas)).toContain(fogFills().at(-1)?.canvas);
  });
});

describe('createMinimap lane pulse', () => {
  const PULSE = '#ffa08a';
  const calls = recordCanvasCalls();
  let minimap: Minimap | null = null;
  let canvas: HTMLCanvasElement;
  const world = newWorld();
  const { lanes, width, height } = selectMap(world);

  afterEach(() => {
    minimap?.dispose();
    minimap = null;
  });

  beforeEach(() => {
    // In the document, so the colour set on the canvas below is its computed style.
    const root = document.createElement('div');
    document.body.append(root);
    minimap = createMinimap(root, {
      groundAt: () => null,
      lookAt: () => undefined,
      viewport: () => ({ left: 0, top: 0, width: 1280, height: 720 }),
      pitch: PITCH,
    });
    canvas = minimap.element;
    canvas.style.setProperty('--minimap-lane-pulse', PULSE);
    canvas.getBoundingClientRect = () => new DOMRect(0, 0, 180, 110);
  });

  const opened = (lane: number): GameEvent => {
    const spawn = lanes[lane]?.waypoints[0] ?? { x: 0, y: 0 };
    return { type: 'laneOpened', lane, x: spawn.x, y: spawn.y, tick: 1 };
  };

  /** Draws a frame and returns the tiles it filled in the pulse colour, as "x,y" keys. */
  function frame(events: readonly GameEvent[], realTime: number, on: World = world): string[] {
    minimap?.update(on, { events, realTime });
    return lastFrame(calls, canvas)
      .filter((call) => call.method === 'fillRect' && call.fillStyle === PULSE)
      .map((call) => `${String(call.args[0])},${String(call.args[1])}`);
  }

  /** Lane `lane`'s road tiles on the map, as "x,y" keys. */
  function road(lane: number): string[] {
    return (lanes[lane]?.tiles ?? [])
      .filter(({ x, y }) => x >= 0 && y >= 0 && x < width && y < height)
      .map(({ x, y }) => `${x},${y}`);
  }

  it('pulses nothing before a lane opens', () => {
    expect(frame([], 0)).toEqual([]);
    expect(canvas.dataset['pulseLane']).toBe('');
  });

  it('pulses only the opened lane’s road, for the banner’s lifetime of real time, and still pings its spawn', () => {
    expect(lanes.length).toBeGreaterThan(1);
    const tiles = road(1);
    expect(tiles.length).toBeGreaterThan(0);
    expect(tiles.some((tile) => !road(0).includes(tile))).toBe(true);

    expect(frame([opened(1)], 10)).toEqual(tiles);
    expect(canvas.dataset['pulseLane']).toBe('1');
    expect(canvas.dataset['pingsLane']).toBe('1');
    expect(frame([], 10 + LANE_OPENED_SECONDS - 0.01)).toEqual(tiles);
    expect(frame([], 10 + LANE_OPENED_SECONDS)).toEqual([]);
    expect(canvas.dataset['pulseLane']).toBe('');
  });

  it('fades from bright to dim and back while it lasts, and leaves the dots at full alpha', () => {
    const alphas = [0, 0.25, 0.5, 1].map((age) => {
      frame(age === 0 ? [opened(1)] : [], 10 + age);
      const drawn = lastFrame(calls, canvas);
      const first = drawn.findIndex((call) => call.fillStyle === PULSE);
      expect(first).toBeGreaterThanOrEqual(0);
      // The next fill after the road (the crater) is back at full alpha.
      const after = drawn.slice(first).find((call) => call.method === 'fillRect' && call.fillStyle !== PULSE);
      expect(after?.globalAlpha).toBe(1);
      return Number(drawn[first]?.globalAlpha);
    });
    expect(alphas[0]).toBe(1);
    expect(alphas[1]).toBeLessThan(1);
    expect(alphas[2]).toBeLessThan(alphas[1] ?? 0);
    expect(alphas[2]).toBeGreaterThan(0);
    expect(alphas[3]).toBeCloseTo(1, 9);
  });

  it('moves to the next lane that opens, restarting its lifetime', () => {
    frame([opened(1)], 10);
    expect(frame([opened(2)], 10 + LANE_OPENED_SECONDS / 2)).toEqual(road(2));
    expect(canvas.dataset['pulseLane']).toBe('2');
    expect(frame([], 10 + LANE_OPENED_SECONDS + 0.5)).toEqual(road(2));
  });

  it('stops on a new world, as a restart does', () => {
    frame([opened(1)], 10);
    expect(frame([], 11, newWorld())).toEqual([]);
    expect(canvas.dataset['pulseLane']).toBe('');
  });
});

/** Ten minutes of game ticks: far more than the starting tower needs to earn one unlock's gold. */
const EARN_TICKS = 60 * 60 * 10;

/** Plays `world` until it can afford a region next to the start, unlocks it, and returns that step's events. */
function unlockARegion(world: World): GameEvent[] {
  const region = selectRegions(world).findIndex((candidate) => candidate.unlockable);
  const cost = selectRegions(world)[region]?.cost.gold ?? Number.POSITIVE_INFINITY;
  for (let ticks = 0; selectHud(world).gold < cost; ticks++) {
    if (ticks > EARN_TICKS) throw new Error(`no ${cost} gold for an unlock in ${EARN_TICKS} ticks`);
    step(world);
  }
  enqueueCommand(world, { type: 'unlockRegion', region });
  step(world);
  const events = [...selectEvents(world)];
  if (!events.some((event) => event.type === 'regionUnlocked')) throw new Error(`region ${region} didn't unlock`);
  return events;
}

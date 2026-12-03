// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import { createWorld, selectMap, setupGame, type GameEvent, type Point } from '../sim/index.ts';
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

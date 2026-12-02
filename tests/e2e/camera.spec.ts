import { expect, test, type Page } from '@playwright/test';
import type { CameraView } from '../../src/cameraHolder.ts';
import type {} from '../../src/debug.ts';
import { TOWER_LANDING_TICKS } from '../../src/sim/config.ts';
import type { Point } from '../../src/sim/index.ts';
import { ZOOM_MAX, ZOOM_MIN } from '../../src/ui/camera.ts';
import { pickBuild } from './buildMenu.ts';
import { parkMouse } from './mouse.ts';
import { MAP, START_VIEW as HOME } from './startMap.ts';
import { clickTile, lookAt, lookHome, nextFrames, screenOf, type ClientPoint } from './tiles.ts';
import { CHEAP_VIEWPORT } from './viewport.ts';

// Acceptance criteria from #334 (camera: #333, design #262 §3), production build, seed 1, paused: the camera moves on
// real time while the game stands still, so these wait on what the view shows, never on a clock.

// Pans, zooms and clicks on tiles, not layout. See viewport.ts.
test.use({ viewport: CHEAP_VIEWPORT });

const START = MAP.regions[MAP.start];
if (START === undefined) throw new Error('map has no start region');
/** The start region's south-west tile: off screen in the start view zoomed in, but buildable. */
const FAR_TILE: Point = { x: START.x + 1, y: START.y + START.size - 2 };
const FAR: Point = { x: FAR_TILE.x + 0.5, y: FAR_TILE.y + 0.5 };
/** The far-tile test's drag: well clear of the centre, and of the canvas edges at the cheap viewport. */
const DRAG_PX = { x: -120, y: 40 } as const;

/** One key per pan direction, arrows and WASD, with the screen direction the ground moves the other way. */
const PAN_KEYS = [
  { keys: ['ArrowRight', 'KeyD'], screen: { x: 1, y: 0 } },
  { keys: ['ArrowLeft', 'KeyA'], screen: { x: -1, y: 0 } },
  { keys: ['ArrowUp', 'KeyW'], screen: { x: 0, y: -1 } },
  { keys: ['ArrowDown', 'KeyS'], screen: { x: 0, y: 1 } },
] as const;

declare global {
  interface Window {
    /** Every view this spec's frame sampler saw, one per frame. */
    cameraTrace?: CameraView[];
  }
}

function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  return errors;
}

const camera = (page: Page): Promise<CameraView> =>
  page.evaluate(() => {
    const game = window.__game;
    if (game === undefined) throw new Error('no __game');
    return game.camera();
  });

const tick = (page: Page): Promise<number> => page.evaluate(() => window.__game?.hud().tick ?? -1);

const distance = (a: Point, b: Point): number => Math.hypot(a.x - b.x, a.y - b.y);

/** A fresh seed-1 game, paused at a fixed tick, in the start view, with the mouse clear of every edge. */
async function openPaused(page: Page): Promise<void> {
  await page.goto('/?debug=1&seed=1');
  await expect(page.locator('#game canvas')).toBeVisible();
  await parkMouse(page);
  await lookHome(page);
  await page.evaluate(() => {
    const game = window.__game;
    if (game === undefined) throw new Error('no __game');
    game.restart();
    game.pause();
    game.step(120);
  });
  await nextFrames(page);
  expect(await camera(page)).toEqual(HOME);
}

/** Holds `key` until the view's centre is `tiles` from where it was, then lets go and waits for the view to settle. */
async function panBy(page: Page, key: string, tiles: number): Promise<void> {
  const from = (await camera(page)).center;
  await page.keyboard.down(key);
  // Every poll is a round trip that waits out a frame, so polling back to back adds no load and keeps overshoot small.
  await expect
    .poll(async () => distance((await camera(page)).center, from), { intervals: [16] })
    .toBeGreaterThanOrEqual(tiles);
  await page.keyboard.up(key);
  await expectSettled(page);
}

/** The view stands still over a few frames: nothing is still panning or zooming it. */
async function expectSettled(page: Page): Promise<void> {
  await expect
    .poll(() =>
      page.evaluate(async () => {
        const game = window.__game;
        if (game === undefined) throw new Error('no __game');
        const before = JSON.stringify(game.camera());
        for (let i = 0; i < 3; i++) await new Promise((resolve) => requestAnimationFrame(resolve));
        return JSON.stringify(game.camera()) === before;
      }),
    )
    .toBe(true);
}

/**
 * The ground distance, in tiles, between `ground` and the ground under `pointer`, in the last drawn view. The
 * projection is affine (orthographic camera), so a pixel offset maps back through the screen steps of one tile in x
 * and one in y.
 */
const groundOffset = (page: Page, ground: Point, pointer: ClientPoint): Promise<number> =>
  page.evaluate(
    ({ ground, pointer }) => {
      const game = window.__game;
      if (game === undefined) throw new Error('no __game');
      const origin = game.screenOf(ground.x, ground.y);
      const alongX = game.screenOf(ground.x + 1, ground.y);
      const alongY = game.screenOf(ground.x, ground.y + 1);
      const ax = alongX.clientX - origin.clientX;
      const ay = alongX.clientY - origin.clientY;
      const bx = alongY.clientX - origin.clientX;
      const by = alongY.clientY - origin.clientY;
      const dx = pointer.clientX - origin.clientX;
      const dy = pointer.clientY - origin.clientY;
      const det = ax * by - ay * bx;
      return Math.hypot((dx * by - dy * bx) / det, (ax * dy - ay * dx) / det);
    },
    { ground, pointer },
  );

async function canvasBox(page: Page): Promise<{ x: number; y: number; width: number; height: number }> {
  const box = await page.locator('#game canvas').boundingBox();
  if (box === null) throw new Error('no canvas box');
  return box;
}

/** Starts recording the view on every frame from now on, replacing any earlier trace. */
const startTrace = (page: Page): Promise<void> =>
  page.evaluate(() => {
    const trace: CameraView[] = [];
    window.cameraTrace = trace;
    const sample = (): void => {
      if (window.cameraTrace !== trace) return;
      const game = window.__game;
      if (game !== undefined) trace.push(game.camera());
      requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  });

const traced = (page: Page): Promise<CameraView[]> => page.evaluate(() => window.cameraTrace ?? []);

/**
 * The view moved since the trace began and its last `frames` views are all the same: it stopped while input still
 * pushes it. Moving first rules out frames recorded before the input arrived.
 */
const stuckFor = (page: Page, frames: number): Promise<boolean> =>
  page.evaluate((n) => {
    const trace = window.cameraTrace ?? [];
    if (trace.length < n) return false;
    const last = JSON.stringify(trace[trace.length - 1]);
    if (JSON.stringify(trace[0]) === last) return false;
    return trace.slice(-n).every((view) => JSON.stringify(view) === last);
  }, frames);

function expectInsideMap(views: readonly CameraView[]): void {
  for (const { center, zoom } of views) {
    expect(center.x).toBeGreaterThanOrEqual(0);
    expect(center.x).toBeLessThanOrEqual(MAP.width);
    expect(center.y).toBeGreaterThanOrEqual(0);
    expect(center.y).toBeLessThanOrEqual(MAP.height);
    expect(zoom).toBeGreaterThanOrEqual(ZOOM_MIN);
    expect(zoom).toBeLessThanOrEqual(ZOOM_MAX);
  }
}

test('pan keys move the view centre, and the ground slides the other way on screen, while the game stays paused', async ({
  page,
}) => {
  // Eight held-key pans, each waiting on real-time frames: slow under software WebGL with many workers.
  test.slow();
  const errors = collectErrors(page);
  await openPaused(page);
  const pausedAt = await tick(page);

  for (const { keys, screen } of PAN_KEYS) {
    for (const key of keys) {
      await test.step(`${key} pans ${JSON.stringify(screen)}`, async () => {
        // Zoomed in, so a pan covers the fewest tiles per second: a held key's pan grows with real time, and one stalled
        // frame must not carry it 30 tiles into the map's edge, where the clamp would bend its direction.
        await lookAt(page, HOME.center, ZOOM_MAX);
        const from = await screenOf(page, HOME.center);
        await panBy(page, key, 2);
        const view = await camera(page);
        expect(view.zoom).toBe(ZOOM_MAX);
        // Pans measure at the canvas centre, so the old centre slides straight along the opposite screen axis.
        const to = await screenOf(page, HOME.center);
        const moved = { x: to.clientX - from.clientX, y: to.clientY - from.clientY };
        expect(moved.x * screen.x + moved.y * screen.y, `old centre moved ${JSON.stringify(moved)}`).toBeLessThan(-20);
        expect(
          Math.abs(moved.x * screen.y - moved.y * screen.x),
          `old centre moved ${JSON.stringify(moved)}, view ${JSON.stringify(view)}`,
        ).toBeLessThan(2);
      });
    }
  }

  expect(await tick(page)).toBe(pausedAt);
  expect(errors).toEqual([]);
});

test('the wheel zooms about the cursor: the ground under it stays within half a tile', async ({ page }) => {
  const errors = collectErrors(page);
  await openPaused(page);
  const box = await canvasBox(page);
  // Off the centre in both screen axes, so a zoom about the centre would visibly move it.
  const ground: Point = { x: HOME.center.x + 4, y: HOME.center.y - 2 };
  const pointer = await screenOf(page, ground);
  expect(pointer.clientX).toBeGreaterThan(box.x + box.width / 2 + 40);
  expect(pointer.clientX).toBeLessThan(box.x + box.width - 40);
  expect(Math.abs(pointer.clientY - (box.y + box.height / 2))).toBeGreaterThan(10);
  expect(pointer.clientY).toBeGreaterThan(box.y + 40);
  await page.mouse.move(pointer.clientX, pointer.clientY);
  await nextFrames(page);

  await test.step('wheel up zooms in', async () => {
    await page.mouse.wheel(0, -250);
    await expect.poll(async () => (await camera(page)).zoom).toBeGreaterThan(HOME.zoom);
    await expectSettled(page);
    expect(await groundOffset(page, ground, pointer)).toBeLessThan(0.5);
    await page.screenshot({ path: 'test-results/camera-zoomed-in.png' });
  });

  await test.step('wheel down zooms back out past the start', async () => {
    const zoomedIn = (await camera(page)).zoom;
    await page.mouse.wheel(0, 500);
    await expect.poll(async () => (await camera(page)).zoom).toBeLessThan(zoomedIn);
    await expectSettled(page);
    expect((await camera(page)).zoom).toBeLessThan(HOME.zoom);
    expect(await groundOffset(page, ground, pointer)).toBeLessThan(0.5);
  });

  expect(errors).toEqual([]);
});

test('Home recentres on the start region at the default zoom', async ({ page }) => {
  const errors = collectErrors(page);
  await openPaused(page);

  await lookAt(page, { x: 8, y: 50 }, 1.7);
  expect(await camera(page)).toEqual({ center: { x: 8, y: 50 }, zoom: 1.7 });
  await page.keyboard.press('Home');
  await expect.poll(() => camera(page)).toEqual(HOME);

  await panBy(page, 'ArrowLeft', 3);
  expect(await camera(page)).not.toEqual(HOME);
  await page.keyboard.press('Home');
  await expect.poll(() => camera(page)).toEqual(HOME);
  expect(errors).toEqual([]);
});

test('the view never leaves the map: lookAt, held pan keys and the wheel all stop at its bounds', async ({ page }) => {
  const errors = collectErrors(page);
  await openPaused(page);

  await test.step('lookAt clamps the centre to the map and the zoom to its range', async () => {
    await lookAt(page, { x: -20, y: -5 }, 100);
    expect(await camera(page)).toEqual({ center: { x: 0, y: 0 }, zoom: ZOOM_MAX });
    await lookAt(page, { x: MAP.width + 20, y: MAP.height + 5 }, 0.01);
    expect(await camera(page)).toEqual({ center: { x: MAP.width, y: MAP.height }, zoom: ZOOM_MIN });
  });

  for (const key of ['ArrowRight', 'ArrowLeft', 'ArrowUp', 'ArrowDown'] as const) {
    await test.step(`holding ${key} stops at the map's edge`, async () => {
      // Zoomed out, so each pan covers the map quickly.
      await lookAt(page, HOME.center, ZOOM_MIN);
      await startTrace(page);
      await page.keyboard.down(key);
      // Held keys move the view every frame until the clamp holds it: still for 10 frames means it is at the edge.
      await expect.poll(() => stuckFor(page, 10), { timeout: 15_000 }).toBe(true);
      await page.keyboard.up(key);
      const views = await traced(page);
      expectInsideMap(views);
      const { center } = views[views.length - 1] ?? HOME;
      const onEdge = center.x === 0 || center.y === 0 || center.x === MAP.width || center.y === MAP.height;
      expect(onEdge, `stopped at ${JSON.stringify(center)}`).toBe(true);
    });
  }

  await test.step('the wheel stops at the zoom limits', async () => {
    await lookAt(page, HOME.center, HOME.zoom);
    const box = await canvasBox(page);
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await startTrace(page);
    await page.mouse.wheel(0, -5000);
    await expect.poll(async () => (await camera(page)).zoom).toBe(ZOOM_MAX);
    await page.mouse.wheel(0, 10_000);
    await expect.poll(async () => (await camera(page)).zoom).toBe(ZOOM_MIN);
    expectInsideMap(await traced(page));
  });

  expect(errors).toEqual([]);
});

test('with the view panned and zoomed, a far tile is built on and then selected where it was clicked', async ({ page }) => {
  const errors = collectErrors(page);
  await openPaused(page);
  await lookAt(page, HOME.center, ZOOM_MAX);
  const box = await canvasBox(page);
  const before = await screenOf(page, FAR);
  const onScreen =
    before.clientX >= box.x && before.clientX <= box.x + box.width && before.clientY >= box.y && before.clientY <= box.y + box.height;
  expect(onScreen, `far tile drawn at ${JSON.stringify(before)}`).toBe(false);

  await pickBuild(page, 'tower');
  await clickTile(page, FAR);
  await expect.poll(() => page.evaluate(() => window.__game?.build().pending?.tile ?? null)).toEqual(FAR_TILE);
  // `clickTile` pans to the tile and keeps the zoom.
  expect((await camera(page)).zoom).toBe(ZOOM_MAX);
  await page.evaluate((ticks) => window.__game?.step(ticks), TOWER_LANDING_TICKS + 1);

  // Pan with a middle-button drag and click where the tower is drawn now, without recentring: the click comes from a view
  // only the drag set. A drag keeps the ground it grabbed under the cursor, so it pans exactly the pixels moved whatever
  // the frame time, where a held key's pan grows with real time (#387 review).
  const grabbed = await screenOf(page, FAR);
  const dropped = { clientX: grabbed.clientX + DRAG_PX.x, clientY: grabbed.clientY + DRAG_PX.y };
  await page.mouse.move(grabbed.clientX, grabbed.clientY);
  await page.mouse.down({ button: 'middle' });
  await page.mouse.move(dropped.clientX, dropped.clientY);
  // A held drag re-anchors every frame, so the view can shift by rounding error and never stands exactly still: wait
  // for the tower to be drawn under the cursor, then release. Releasing before a frame applied the move would drop it.
  const offDrop = async (): Promise<number> => {
    const at = await screenOf(page, FAR);
    return Math.max(Math.abs(at.clientX - dropped.clientX), Math.abs(at.clientY - dropped.clientY));
  };
  await expect.poll(offDrop).toBeLessThan(1.5);
  await page.mouse.up({ button: 'middle' });
  await expectSettled(page);
  expect(await offDrop(), 'tower drawn under the drop point').toBeLessThan(1.5);
  const panned = await screenOf(page, FAR);
  await nextFrames(page);
  await page.mouse.click(panned.clientX, panned.clientY);
  await expect.poll(() => page.evaluate(() => window.__game?.selection() ?? null)).toMatchObject(FAR);
  await nextFrames(page);
  await parkMouse(page);
  await page.screenshot({ path: 'test-results/camera-far-tower-selected.png' });
  expect(errors).toEqual([]);
});

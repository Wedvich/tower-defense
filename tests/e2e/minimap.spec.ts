import { expect, test, type Locator, type Page } from '@playwright/test';
import type {} from '../../src/debug.ts';
import { CAMERA_PITCH } from '../../src/render/camera.ts';
import { TOWER_LANDING_TICKS } from '../../src/sim/config.ts';
import type { Point } from '../../src/sim/index.ts';
import { PING_SECONDS } from '../../src/ui/minimap-pings.ts';
import { minimapProjection, type MutablePoint } from '../../src/ui/minimap.ts';
import { pickBuild } from './buildMenu.ts';
import { parkMouse } from './mouse.ts';
import { field, MAP } from './startMap.ts';
import { clickTile, lookAt, nextFrames } from './tiles.ts';
import { REVIEW_VIEWPORT } from './viewport.ts';
import { collectErrors } from './errors.ts';

// Acceptance criteria from #420 (minimap #418, pings #419, by kind since #451), production build, seed 1. Clicks are aimed with the
// minimap's own projection for its CSS rect, and pixels are read from its canvas: happy-dom has no 2D context.

/**
 * How far the camera's centre may land from the tile clicked. At 1280×720 the minimap is 179.1875 px wide; clicks
 * mapped with a projection for the rounded `clientWidth` (179) land up to about 0.13 tile off (0.034 at tile (1, 1)),
 * so this must stay well under that.
 */
const CENTRE_TOLERANCE = 0.02;
/**
 * Layout rounds a box to 1/64 px. A drawing fitted to the 179 px `clientWidth` instead of 179.1875 is about 0.11 px
 * shorter.
 */
const HEIGHT_TOLERANCE_PX = 2 / 64;

/** Ground points across the map: its four corners, the middle, and two off-axis points. */
const CLICK_TILES: readonly Point[] = [
  { x: 1, y: 1 },
  { x: 59, y: 1 },
  { x: 1, y: 59 },
  { x: 59, y: 59 },
  { x: 30, y: 30 },
  { x: 12, y: 40 },
  { x: 45, y: 15 },
];

/** Where the tower goes in the pixel test: a free tile beside the west lane's last leg (placement.spec.ts). */
const TOWER_CENTRE = field({ x: 7.5, y: 11.5 });

/** Ticks of real frames to run before the first eruption: more than the catch-up the first frame after a clock jump runs. */
const FRAMED_TICKS_BEFORE_ERUPTION = 30;
/** One 60 fps frame of the page clock, in ms. */
const FRAME_MS = 16;
/** Frames to wait for the eruption at most: the framed ticks at ×1, with room to spare. */
const MAX_FRAMES_TO_ERUPTION = FRAMED_TICKS_BEFORE_ERUPTION * 4;

const minimapOf = (page: Page): Locator => page.getByRole('img', { name: 'Minimap' });

const centre = (page: Page): Promise<Point> =>
  page.evaluate(() => {
    const game = window.__game;
    if (game === undefined) throw new Error('no __game');
    return game.camera().center;
  });

/** A fresh seed-1 game, paused at a fixed tick, with the mouse clear of every edge. */
async function openPaused(page: Page): Promise<void> {
  await page.goto('/?debug=1&seed=1');
  await expect(minimapOf(page)).toBeVisible();
  await parkMouse(page);
  await restartPaused(page);
  await nextFrames(page);
}

/** Restarts and pauses in one task, then steps to a fixed tick, so every call leaves the same world. */
const restartPaused = (page: Page): Promise<void> =>
  page.evaluate(() => {
    const game = window.__game;
    if (game === undefined) throw new Error('no __game');
    game.restart();
    game.pause();
    game.step(120);
  });

/** Client pixels of `tile` on the minimap, by its projection for the rect it has now. */
async function minimapPoint(minimap: Locator, tile: Point): Promise<{ x: number; y: number }> {
  const rect = await minimap.evaluate((element) => {
    const { left, top, width } = element.getBoundingClientRect();
    return { left, top, width };
  });
  const out: MutablePoint = { x: 0, y: 0 };
  minimapProjection(MAP.width, MAP.height, CAMERA_PITCH, rect.width).toMinimap(tile.x, tile.y, out);
  return { x: rect.left + out.x, y: rect.top + out.y };
}

function expectCentreAt(actual: Point, tile: Point): void {
  expect(Math.abs(actual.x - tile.x), `centre x ${actual.x} for tile x ${tile.x}`).toBeLessThan(CENTRE_TOLERANCE);
  expect(Math.abs(actual.y - tile.y), `centre y ${actual.y} for tile y ${tile.y}`).toBeLessThan(CENTRE_TOLERANCE);
}

/** Neither a selection nor a pending build: the minimap's input never reaches the scene. */
async function expectSceneUntouched(page: Page): Promise<void> {
  const state = await page.evaluate(() => {
    const game = window.__game;
    if (game === undefined) throw new Error('no __game');
    return { selection: game.selection(), pending: game.build().pending };
  });
  expect(state).toEqual({ selection: null, pending: null });
}

test.describe('at 1280×720, where the minimap is a fractional 179.1875 px wide', () => {
  test.use({ viewport: REVIEW_VIEWPORT });

  test('a click on the minimap centres the camera on that ground point and selects nothing', async ({ page }) => {
    const errors = collectErrors(page);
    await openPaused(page);
    const minimap = minimapOf(page);
    const box = await minimap.evaluate((element) => {
      const { width, height } = element.getBoundingClientRect();
      return { width, height, clientWidth: element.clientWidth };
    });
    expect(box.width, 'a fractional width, or this test proves nothing about it').not.toBe(box.clientWidth);
    // `look()` maps clicks from the rect's width whatever was drawn, so the clicks alone pass with a drawing fitted to
    // `clientWidth`. The height pins the drawing: `fit()` sets it from the width it fitted to.
    const fitted = minimapProjection(MAP.width, MAP.height, CAMERA_PITCH, box.width);
    expect(Math.abs(box.height - fitted.height), `height ${box.height} for width ${box.width}`).toBeLessThan(
      HEIGHT_TOLERANCE_PX,
    );

    for (const tile of CLICK_TILES) {
      const at = await minimapPoint(minimap, tile);
      await page.mouse.click(at.x, at.y);
      expectCentreAt(await centre(page), tile);
    }
    await expectSceneUntouched(page);
    expect(errors).toEqual([]);
  });

  test('a drag across the minimap keeps the camera under the pointer, and stops when the button goes up', async ({
    page,
  }) => {
    const errors = collectErrors(page);
    await openPaused(page);
    const minimap = minimapOf(page);

    const path: readonly Point[] = [12, 21, 30, 39, 48].map((x) => ({ x, y: 30 }));
    const first = path[0];
    if (first === undefined) throw new Error('empty drag path');
    const start = await minimapPoint(minimap, first);
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    for (const tile of path) {
      const at = await minimapPoint(minimap, tile);
      await page.mouse.move(at.x, at.y);
      expectCentreAt(await centre(page), tile);
    }
    await page.mouse.up();

    const end = await centre(page);
    const after = await minimapPoint(minimap, { x: 30, y: 45 });
    await page.mouse.move(after.x, after.y);
    await nextFrames(page);
    expect(await centre(page)).toEqual(end);
    await expectSceneUntouched(page);
    expect(errors).toEqual([]);
  });
});

interface Snapshot {
  /** The whole minimap as drawn last frame. */
  readonly picture: string;
  /** The backing-store pixel under the tile asked for, as `[r, g, b, a]`. */
  readonly pixel: number[];
}

/** The minimap's picture and its pixel under `tile`, in one round trip: each waits out a software-GL frame (#352). */
async function snapshot(minimap: Locator, tile: Point): Promise<Snapshot> {
  const width = await minimap.evaluate((element) => element.getBoundingClientRect().width);
  const at: MutablePoint = { x: 0, y: 0 };
  minimapProjection(MAP.width, MAP.height, CAMERA_PITCH, width).toMinimap(tile.x, tile.y, at);
  return minimap.evaluate(
    (element, { x, y }) => {
      if (!(element instanceof HTMLCanvasElement)) throw new Error('minimap is not a canvas');
      const context = element.getContext('2d');
      if (context === null) throw new Error('minimap has no 2D context');
      const ratio = window.devicePixelRatio;
      const pixel = [...context.getImageData(Math.floor(x * ratio), Math.floor(y * ratio), 1, 1).data];
      return { picture: element.toDataURL(), pixel };
    },
    { x: at.x, y: at.y },
  );
}

/** A `--minimap-*` colour from the stylesheet, as opaque `[r, g, b, a]`. */
async function cssColor(minimap: Locator, property: string): Promise<number[]> {
  const value = await minimap.evaluate((element, name) => getComputedStyle(element).getPropertyValue(name), property);
  const hex = /#([0-9a-f]{6})/i.exec(value)?.[1];
  if (hex === undefined) throw new Error(`${property} is not a #rrggbb colour: "${value}"`);
  return [0, 2, 4].map((at) => Number.parseInt(hex.slice(at, at + 2), 16)).concat(255);
}

test('placing a tower draws a tower dot at its tile; a restart redraws the terrain without it', async ({ page }) => {
  const errors = collectErrors(page);
  await openPaused(page);
  const minimap = minimapOf(page);
  const towerColor = await cssColor(minimap, '--minimap-tower');
  // The outline is drawn over the dots: centring the view on the tower keeps it far from the dot.
  await lookAt(page, TOWER_CENTRE);
  const before = await snapshot(minimap, TOWER_CENTRE);
  expect(before.pixel[3], 'terrain under the tower tile is opaque').toBe(255);
  expect(before.pixel).not.toEqual(towerColor);

  await pickBuild(page, 'tower');
  await clickTile(page, TOWER_CENTRE);
  const pending = await page.evaluate((ticks) => {
    const game = window.__game;
    if (game === undefined) throw new Error('no __game');
    game.step(ticks);
    return game.build().pending;
  }, TOWER_LANDING_TICKS + 1);
  expect(pending).toBeNull();
  await nextFrames(page);
  const placed = await snapshot(minimap, TOWER_CENTRE);
  expect(placed.pixel).toEqual(towerColor);
  expect(placed.picture).not.toBe(before.picture);

  // Same seed, tick and view as `before`: the picture must come back exactly, terrain drawn and the tower gone.
  await restartPaused(page);
  await lookAt(page, TOWER_CENTRE);
  const restarted = await snapshot(minimap, TOWER_CENTRE);
  expect(restarted.pixel).toEqual(before.pixel);
  expect(restarted.picture).toBe(before.picture);

  // Every world has the same map, so a stale terrain canvas would pass the equality above. The terrain colours are
  // read from computed style on each redraw: change them, restart again, and only a redrawn terrain shows the new one.
  const marker = [1, 2, 3, 255];
  await minimap.evaluate((element) => {
    if (!(element instanceof HTMLElement)) throw new Error('minimap is not an HTML element');
    for (const kind of ['grass', 'forest', 'mountain', 'lane']) element.style.setProperty(`--minimap-${kind}`, '#010203');
  });
  await restartPaused(page);
  await lookAt(page, TOWER_CENTRE);
  const recoloured = await snapshot(minimap, TOWER_CENTRE);
  expect(recoloured.pixel, 'terrain redrawn with the colours it has now, not left stale').toEqual(marker);
  expect(errors).toEqual([]);
});

// Pings only come from events of real frames: `__game.step()`'s events never reach the frame the minimap reads (QA on
// PR #430). So the page clock drives the frames, paused so time moves only when the test runs it. Leaks no longer ping
// (#451): the eruption's own leak, in the same frame, adds nothing to the count.
test('an eruption through real frames rings the crater, its leaks don’t ping, and the ring is gone once its lifetime has passed', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await page.clock.install();
  await page.goto('/?debug=1&seed=1');
  const minimap = minimapOf(page);
  await expect(minimap).toBeVisible();
  await parkMouse(page);
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1000);

  // Find the first eruption's tick by stepping, then replay the same game to just short of it.
  const eruptionTick = await page.evaluate(() => {
    const game = window.__game;
    if (game === undefined) throw new Error('no __game');
    game.restart();
    game.pause();
    while (game.hud().volcano.eruptions === 0 && game.hud().tick < 20_000) game.step();
    return game.hud().tick;
  });
  expect(eruptionTick).toBeLessThan(20_000);
  const lanesBefore = await page.evaluate((ticks) => {
    const game = window.__game;
    if (game === undefined) throw new Error('no __game');
    game.restart();
    game.pause();
    game.step(ticks);
    if (game.hud().volcano.eruptions !== 0) throw new Error('erupted before the framed ticks');
    game.resume();
    return game.hud().lanesLive;
  }, eruptionTick - FRAMED_TICKS_BEFORE_ERUPTION - 1);
  await expect(minimap).toHaveAttribute('data-pings', '0');

  const eruptions = (): Promise<number> => page.evaluate(() => window.__game?.hud().volcano.eruptions ?? -1);
  let frames = 0;
  while ((await eruptions()) === 0 && frames < MAX_FRAMES_TO_ERUPTION) {
    await page.clock.runFor(FRAME_MS);
    frames++;
  }
  expect(await eruptions()).toBe(1);
  // A further eruption or a new lane would start pings of their own; the stepped pausing tick sends its events nowhere.
  await page.evaluate(() => window.__game?.pause());
  // No lane opened in the framed ticks, so the eruption's ring is the only ping.
  expect(await page.evaluate(() => window.__game?.hud().lanesLive)).toBe(lanesBefore);
  await expect(minimap).toHaveAttribute('data-pings-eruption', '1');
  await expect(minimap).toHaveAttribute('data-pings-lane', '0');
  await expect(minimap).toHaveAttribute('data-pings', '1');

  // The ring started on the frame that collected the eruption, within one frame of now.
  const lifetimeMs = PING_SECONDS * 1000;
  await page.clock.runFor(lifetimeMs - 6 * FRAME_MS);
  await expect(minimap).toHaveAttribute('data-pings-eruption', '1');
  await page.clock.runFor(8 * FRAME_MS);
  await expect(minimap).toHaveAttribute('data-pings-eruption', '0');
  await expect(minimap).toHaveAttribute('data-pings', '0');
  expect(errors).toEqual([]);
});

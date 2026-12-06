import { expect, test, type Locator, type Page } from '@playwright/test';
import type {} from '../../src/debug.ts';
import { CAMERA_PITCH } from '../../src/render/camera.ts';
import { LANE_OPENED_SECONDS } from '../../src/ui/lane-opened.ts';
import { PING_SECONDS } from '../../src/ui/minimap-pings.ts';
import { minimapProjection } from '../../src/ui/minimap.ts';
import { collectErrors } from './errors.ts';
import { cssColor, expectRingAt, pixelsNear, RING_DEVICE_SCALE, snapshot } from './minimapPixels.ts';
import { parkMouse } from './mouse.ts';
import { MAP } from './startMap.ts';
import { nextFrames } from './tiles.ts';

// The lane schedule's pings and HUD lines (#450, #451), from #452, production build, seed 1. Pings and the "A new lane
// opens" line are checked as a player sees them, from events of real frames. So each test finds its event's tick by
// stepping, replays the same game to just short of it, and lets the page clock run real frames over it, paused so time
// moves only when the test runs it.

/** Ticks of real frames to run before the event: more than the catch-up the first frame after a clock jump runs. */
const FRAMED_TICKS = 30;
/** One 60 fps frame of the page clock, in ms. */
const FRAME_MS = 16;
/** Frames to wait for the event at most: the framed ticks at ×1, with room to spare. */
const MAX_FRAMES = FRAMED_TICKS * 4;
/**
 * Lane 1, the second lane, opens with wave 6 and spawns in the north region (#448's W, N, E, S order), which the fixed
 * view shows at the top right (#595).
 */
const LANE = 1;
const LANE_WAVE = 6;
/**
 * Most backing-store px a pulse pixel may lie from its nearest road tile's centre: half a tile's diagonal on the minimap
 * plus anti-aliasing. A pixel of another lane's road lies a tile or more off.
 */
const PULSE_ROAD_TOLERANCE_PX = 2;

/** What a test waits for: the HUD's wave reaching `wave`, or its leak count reaching `leaks`. */
type Target = { readonly wave?: number; readonly leaks?: number };

const minimapOf = (page: Page): Locator => page.getByRole('img', { name: 'Minimap' });

/** A seed-1 game on a paused page clock, run in real frames up to the frame that reaches `target`, then paused. */
async function frameUntil(page: Page, target: Target): Promise<void> {
  await page.clock.install();
  await page.goto('/?debug=1&seed=1');
  await expect(minimapOf(page)).toBeVisible();
  await parkMouse(page);
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1000);

  const tick = await page.evaluate(({ target: { wave = 0, leaks = 0 }, framed }) => {
    const game = window.__game;
    if (game === undefined) throw new Error('no __game');
    const reached = (): boolean => game.hud().wave >= wave && game.hud().leaks >= leaks;
    game.restart();
    game.pause();
    while (!reached() && game.hud().tick < 20_000) game.step();
    if (!reached()) throw new Error('never reached the target');
    const at = game.hud().tick;
    game.restart();
    game.pause();
    game.step(at - framed - 1);
    if (reached()) throw new Error('reached the target before the framed ticks');
    return at;
  }, { target, framed: FRAMED_TICKS });
  expect(tick).toBeGreaterThan(FRAMED_TICKS);
  // The stepped ticks' events reach the next frame (#558): since #568 seed 1's first eruption comes before wave 6, so
  // let its ring run out, still paused, before the framed ticks.
  await page.clock.runFor(PING_SECONDS * 1000 + 2 * FRAME_MS);
  await expect(minimapOf(page)).toHaveAttribute('data-pings', '0');
  await page.evaluate(() => window.__game?.resume());

  const reached = (): Promise<boolean> =>
    page.evaluate(({ wave = 0, leaks = 0 }) => {
      const hud = window.__game?.hud();
      return hud !== undefined && hud.wave >= wave && hud.leaks >= leaks;
    }, target);
  for (let frames = 0; !(await reached()) && frames < MAX_FRAMES; frames++) await page.clock.runFor(FRAME_MS);
  expect(await reached()).toBe(true);
  // Paused, the game's own frames still draw the UI, and nothing else happens that could ping.
  await page.evaluate(() => window.__game?.pause());
}

// At scale 1: the line's lifetime takes 5 s of frames, which at scale 2 cost a software-GL machine twice as long.
test('a lane opening through real frames announces it under the bar for the line’s lifetime', async ({ page }) => {
  const errors = collectErrors(page);
  const opened = page.getByTestId('hud-lane-opened');
  const next = page.getByTestId('hud-next-lane');
  await frameUntil(page, { wave: LANE_WAVE });

  expect(await page.evaluate(() => window.__game?.hud())).toMatchObject({ wave: LANE_WAVE, lanesLive: 2, nextLaneWave: 11 });
  await expect(opened).toBeVisible();
  await expect(opened).toHaveText('A new lane opens from the top right');
  await expect(next).toHaveText('New lane at wave 11');
  // The minimap pulses the new lane's road alongside: on its tiles only, as bright as it gets on the first frame.
  const minimap = minimapOf(page);
  await expect(minimap).toHaveAttribute('data-pulse-lane', String(LANE));
  const pulseColor = await cssColor(minimap, '--minimap-lane-pulse');
  const pulsing = await pixelsNear(minimap, pulseColor);
  expect(pulsing.pixels.size).toBeGreaterThan(0);
  await expectOnRoad(minimap, pulsing, LANE);

  // The line started on the frame that collected the event, within one frame of now; the pulse goes with it.
  await page.clock.runFor(LANE_OPENED_SECONDS * 1000 - 6 * FRAME_MS);
  await expect(opened).toBeVisible();
  await expect(minimap).toHaveAttribute('data-pulse-lane', String(LANE));
  await page.clock.runFor(8 * FRAME_MS);
  await expect(opened).toBeHidden();
  await expect(minimap).toHaveAttribute('data-pulse-lane', '');
  expect((await pixelsNear(minimap, pulseColor)).pixels.size).toBe(0);
  await expect(next).toHaveText('New lane at wave 11');
  expect(errors).toEqual([]);
});

/** Expects every pixel in `pixels` to lie on lane `lane`'s road on the minimap, within `PULSE_ROAD_TOLERANCE_PX`. */
async function expectOnRoad(minimap: Locator, { width, pixels }: Awaited<ReturnType<typeof pixelsNear>>, lane: number): Promise<void> {
  // One round trip for the projection, then pure math per tile: each `minimapPixel` waits out a software-GL frame.
  const { width: cssWidth, ratio } = await minimap.evaluate((element) => ({
    width: element.getBoundingClientRect().width,
    ratio: window.devicePixelRatio,
  }));
  const projection = minimapProjection(MAP.width, MAP.height, CAMERA_PITCH, cssWidth);
  const centres = (MAP.lanes[lane]?.tiles ?? []).map((tile) => {
    const at = projection.toMinimap(tile.x + 0.5, tile.y + 0.5, { x: 0, y: 0 });
    return { x: at.x * ratio, y: at.y * ratio };
  });
  const off = [...pixels].filter((pixel) => {
    const x = (pixel % width) + 0.5;
    const y = Math.floor(pixel / width) + 0.5;
    return !centres.some((centre) => Math.hypot(centre.x - x, centre.y - y) <= PULSE_ROAD_TOLERANCE_PX);
  });
  expect(off, `pulse pixels off lane ${lane}'s road`).toEqual([]);
}

test('a leak through real frames adds no ping, and opens no lane', async ({ page }) => {
  const errors = collectErrors(page);
  await frameUntil(page, { leaks: 1 });
  const minimap = minimapOf(page);

  expect(await page.evaluate(() => window.__game?.hud())).toMatchObject({
    leaks: 1,
    lanesLive: 1,
    nextLaneWave: LANE_WAVE,
    volcano: { eruptions: 0 },
  });
  await expect(minimap).toHaveAttribute('data-pings', '0');
  await expect(minimap).toHaveAttribute('data-pings-lane', '0');
  await expect(minimap).toHaveAttribute('data-pings-eruption', '0');
  await expect(page.getByTestId('hud-lane-opened')).toBeHidden();
  await expect(page.getByTestId('hud-next-lane')).toHaveText(`New lane at wave ${LANE_WAVE}`);
  expect(errors).toEqual([]);
});

test.describe('at device scale 2', () => {
  // The lane ring: so a ring a tile off the spawn fails `expectRingAt` (see `RING_DEVICE_SCALE`). The lava: at scale 1
  // its tile projects to a diamond about 3 × 1.7 px, so the pixel under its centre can straddle its edge and blend with
  // the rock round it. At 2 that pixel lies wholly inside the diamond.
  test.use({ deviceScaleFactor: RING_DEVICE_SCALE });

  test('a lane opening through real frames pings its spawn for the ping’s lifetime', async ({ page }) => {
    const errors = collectErrors(page);
    await frameUntil(page, { wave: LANE_WAVE });
    const minimap = minimapOf(page);
    const spawn = MAP.lanes[LANE]?.waypoints[0];
    if (spawn === undefined) throw new Error(`the map has no lane ${LANE}`);

    expect(await page.evaluate(() => window.__game?.hud())).toMatchObject({ wave: LANE_WAVE, lanesLive: 2 });
    await expect(minimap).toHaveAttribute('data-pings-lane', '1');
    await expect(minimap).toHaveAttribute('data-pings-eruption', '0');
    await expect(minimap).toHaveAttribute('data-pings', '1');
    const laneColor = await cssColor(minimap, '--minimap-ping-lane');
    const ringing = await pixelsNear(minimap, laneColor);

    // The ping started on the frame that collected the event, within one frame of now.
    await page.clock.runFor(PING_SECONDS * 1000 - 6 * FRAME_MS);
    await expect(minimap).toHaveAttribute('data-pings-lane', '1');
    await page.clock.runFor(8 * FRAME_MS);
    await expect(minimap).toHaveAttribute('data-pings-lane', '0');
    await expect(minimap).toHaveAttribute('data-pings', '0');
    await expectRingAt(minimap, ringing, await pixelsNear(minimap, laneColor), spawn);
    expect(errors).toEqual([]);
  });

  test('the minimap marks the crater with lava at its centre', async ({ page }) => {
    const errors = collectErrors(page);
    await page.goto('/?debug=1&seed=1');
    const minimap = minimapOf(page);
    await expect(minimap).toBeVisible();
    await parkMouse(page);
    await page.evaluate(() => {
      const game = window.__game;
      if (game === undefined) throw new Error('no __game');
      game.restart();
      game.pause();
      game.step(120);
    });
    await nextFrames(page);
    if (MAP.crater === null) throw new Error('the map has no crater');

    const { pixel } = await snapshot(minimap, MAP.crater);
    expect(pixel).toEqual(await cssColor(minimap, '--minimap-crater-lava'));
    expect(errors).toEqual([]);
  });
});

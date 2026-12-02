import type { Page } from '@playwright/test';
import type {} from '../../src/debug.ts';
import type { Point } from '../../src/sim/index.ts';
import { START_VIEW } from './startMap.ts';

// Ground points in specs are sim tiles. The camera pans and zooms (#333), so a tile is only on screen once the view is
// on it: `lookAt` it first. `showTile`, `hoverTile` and `clickTile` do that themselves (#334).

export interface ClientPoint {
  readonly clientX: number;
  readonly clientY: number;
}

/** Centres the view on `point`, at `zoom` if given, and resolves once a frame is drawn with that view. */
export async function lookAt(page: Page, point: Point, zoom?: number): Promise<void> {
  await page.evaluate(
    async ({ x, y, zoom }) => {
      const game = window.__game;
      if (game === undefined) throw new Error('no __game');
      await game.lookAt(x, y, zoom);
    },
    { x: point.x, y: point.y, zoom },
  );
}

/**
 * Back to the view a game opens in. Specs that measure the start framing call this after `parkMouse`: before the mouse
 * is parked it rests at (0, 0), whose edge scroll may already have panned the view.
 */
export function lookHome(page: Page): Promise<void> {
  return lookAt(page, START_VIEW.center, START_VIEW.zoom);
}

/**
 * Client pixels of ground point `point` as drawn last frame, without moving the view: only on screen if the view is on
 * it. For several points in one view, such as a ring around a tower, `lookAt` once and call this for each.
 */
export function screenOf(page: Page, point: Point): Promise<ClientPoint> {
  return page.evaluate(([x, y]) => {
    const game = window.__game;
    if (game === undefined) throw new Error('no __game');
    return game.screenOf(x, y);
  }, [point.x, point.y] as const);
}

/** Centres the view on `point` and returns where it is drawn, in one round trip. */
export function showTile(page: Page, point: Point): Promise<ClientPoint> {
  return page.evaluate(async ([x, y]) => {
    const game = window.__game;
    if (game === undefined) throw new Error('no __game');
    await game.lookAt(x, y);
    return game.screenOf(x, y);
  }, [point.x, point.y] as const);
}

/**
 * Two frames by default, so input has re-picked under the pointer and render has drawn the result. Longer waits stay
 * one round trip: under software WebGL each round trip waits out a rendered frame of its own (#352).
 */
export function nextFrames(page: Page, frames = 2): Promise<void> {
  return page.evaluate(async (n) => {
    for (let i = 0; i < n; i++) await new Promise((resolve) => requestAnimationFrame(resolve));
  }, frames);
}

/** Brings `point` into view and rests the mouse on it, with hover re-picked. */
export async function hoverTile(page: Page, point: Point): Promise<ClientPoint> {
  const at = await showTile(page, point);
  await page.mouse.move(at.clientX, at.clientY);
  await nextFrames(page);
  return at;
}

/** Brings `point` into view and clicks it. Hovers first, so the click lands where the cursor already is. */
export async function clickTile(page: Page, point: Point, button: 'left' | 'right' = 'left'): Promise<ClientPoint> {
  const at = await hoverTile(page, point);
  await page.mouse.click(at.clientX, at.clientY, { button });
  return at;
}

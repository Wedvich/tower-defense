import { expect, test, type Page } from '@playwright/test';
import type {} from '../../src/debug.ts';

function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  return errors;
}

interface ClientPoint {
  readonly clientX: number;
  readonly clientY: number;
}

const screenOf = (page: Page, x: number, y: number): Promise<ClientPoint> =>
  page.evaluate(([px, py]) => {
    const game = window.__game;
    if (game === undefined) throw new Error('no __game');
    return game.screenOf(px, py);
  }, [x, y] as const);

/** Two frames, so the renderer has drawn the current world at the current size. */
const nextFrames = (page: Page): Promise<void> =>
  page.evaluate(
    () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
  );

/** Paused at a fixed tick, then drawn. */
async function openPaused(page: Page): Promise<void> {
  await page.goto('/?debug=1&seed=1');
  await expect(page.locator('#game canvas')).toBeVisible();
  await page.evaluate(() => {
    const game = window.__game;
    if (game === undefined) throw new Error('no __game');
    game.restart();
    game.pause();
    game.step(120);
  });
  await nextFrames(page);
}

/** RGB of the screenshot pixel at a client point, read from what the player sees rather than from the sim. */
async function pixelAt(page: Page, point: ClientPoint): Promise<readonly [number, number, number]> {
  const png = await page.screenshot({ clip: { x: Math.round(point.clientX), y: Math.round(point.clientY), width: 1, height: 1 } });
  return page.evaluate(async (base64) => {
    const image = new Image();
    image.src = `data:image/png;base64,${base64}`;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = 1;
    canvas.height = 1;
    const context = canvas.getContext('2d');
    if (context === null) throw new Error('no 2d context');
    context.drawImage(image, 0, 0);
    const [r = 0, g = 0, b = 0] = context.getImageData(0, 0, 1, 1).data;
    return [r, g, b] as const;
  }, png.toString('base64'));
}

/** Test-only marker so the screenshot shows where each point landed. */
async function mark(page: Page, points: readonly ClientPoint[]): Promise<void> {
  await page.evaluate((list) => {
    for (const { clientX, clientY } of list) {
      const dot = document.createElement('div');
      dot.style.cssText = `position:fixed;left:${clientX - 6}px;top:${clientY - 6}px;width:12px;height:12px;border:2px solid #f0f;border-radius:50%;pointer-events:none;z-index:9999`;
      document.body.append(dot);
    }
  }, points);
}

type Rgb = readonly [number, number, number];

const BACKGROUND: Rgb = [0x10, 0x12, 0x18];
const isBackground = ([r, g, b]: Rgb): boolean =>
  Math.abs(r - BACKGROUND[0]) <= 4 && Math.abs(g - BACKGROUND[1]) <= 4 && Math.abs(b - BACKGROUND[2]) <= 4;
const isGrass = ([r, g, b]: Rgb): boolean => g > r + 15 && g > b + 15;

/** Tower, a grass tile away from the path, and a point beside the map that is still inside the viewport. */
async function landmarks(page: Page): Promise<{ tower: ClientPoint; grass: ClientPoint; offMap: ClientPoint }> {
  return {
    tower: await screenOf(page, 6.5, 6.5),
    grass: await screenOf(page, 14.5, 11.5),
    offMap: await screenOf(page, -2, 6.5),
  };
}

async function expectOnCanvas(page: Page, point: ClientPoint): Promise<void> {
  const box = await page.locator('#game canvas').boundingBox();
  if (box === null) throw new Error('no canvas box');
  expect(point.clientX).toBeGreaterThan(box.x);
  expect(point.clientX).toBeLessThan(box.x + box.width);
  expect(point.clientY).toBeGreaterThan(box.y);
  expect(point.clientY).toBeLessThan(box.y + box.height);
}

async function expectLandmarksDrawn(page: Page): Promise<void> {
  const { tower, grass, offMap } = await landmarks(page);
  await expectOnCanvas(page, tower);
  const towerPixel = await pixelAt(page, tower);
  expect(isGrass(towerPixel) || isBackground(towerPixel), `tower pixel ${towerPixel.join(',')}`).toBe(false);
  expect(isGrass(await pixelAt(page, grass))).toBe(true);
  expect(isBackground(await pixelAt(page, offMap))).toBe(true);
}

test('screenOf and selection answer plain JSON in page.mouse client coordinates', async ({ page }) => {
  const errors = collectErrors(page);
  await openPaused(page);

  const tower = await screenOf(page, 6.5, 6.5);
  expect(Object.keys(tower).sort()).toEqual(['clientX', 'clientY']);
  expect(Number.isFinite(tower.clientX) && Number.isFinite(tower.clientY)).toBe(true);
  expect(
    await page.evaluate(() => {
      const game = window.__game;
      if (game === undefined) throw new Error('no __game');
      return game.selection();
    }),
  ).toBeNull();

  await expectLandmarksDrawn(page);
  const { grass, offMap } = await landmarks(page);
  await mark(page, [tower, grass, offMap]);
  await page.screenshot({ path: 'test-results/screen-of.png' });
  expect(errors).toEqual([]);
});

test('screenOf follows a window resize', async ({ page }) => {
  const errors = collectErrors(page);
  await openPaused(page);
  const before = await screenOf(page, 6.5, 6.5);

  await page.setViewportSize({ width: 900, height: 900 });
  await nextFrames(page);

  expect(await screenOf(page, 6.5, 6.5)).not.toEqual(before);
  await expectLandmarksDrawn(page);
  expect(errors).toEqual([]);
});

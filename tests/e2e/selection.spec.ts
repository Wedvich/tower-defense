import { expect, test, type Page } from '@playwright/test';
import type {} from '../../src/debug.ts';
import { field } from './startMap.ts';
import { parkMouse } from './mouse.ts';
import { lookAt, screenOf, type ClientPoint } from './tiles.ts';
import { REVIEW_VIEWPORT } from './viewport.ts';

// The range circle on screen is this spec's review evidence, and its pixel probes read it (#399).
test.use({ viewport: REVIEW_VIEWPORT });

// Acceptance criteria from #97 (design: #88, points 1 to 3), production build, seed 1.

function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  return errors;
}

type Rgb = readonly [number, number, number];

const TOWER = field({ x: 6.5, y: 6.5 });
const GRASS = field({ x: 14.5, y: 11.5 });

const selectedEntity = (page: Page): Promise<number | null> =>
  page.evaluate(() => {
    const game = window.__game;
    if (game === undefined) throw new Error('no __game');
    return game.selection()?.entity ?? null;
  });

const cursor = (page: Page): Promise<string> => page.locator('#game canvas').evaluate((canvas) => canvas.style.cursor);

/** Two frames, so the renderer has drawn the current world and overlay. */
const nextFrames = (page: Page): Promise<void> =>
  page.evaluate(
    () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
  );

async function moveTo(page: Page, point: ClientPoint): Promise<void> {
  await page.mouse.move(point.clientX, point.clientY);
}

async function clickAt(page: Page, point: ClientPoint): Promise<void> {
  await page.mouse.click(point.clientX, point.clientY);
}

/**
 * RGB at each client point of one viewport screenshot: what the player sees, not what the sim says. One screenshot
 * for all points, because under CI's software WebGL each screenshot waits out a frame and per-point ones time out.
 */
async function pixelsAt(page: Page, points: readonly ClientPoint[]): Promise<Rgb[]> {
  const png = await page.screenshot();
  return page.evaluate(
    async ([base64, list]) => {
      const image = new Image();
      image.src = `data:image/png;base64,${base64}`;
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = image.width;
      canvas.height = image.height;
      const context = canvas.getContext('2d');
      if (context === null) throw new Error('no 2d context');
      context.drawImage(image, 0, 0);
      // Screenshot pixels per CSS pixel, in case the device scale factor isn't 1.
      const scale = image.width / window.innerWidth;
      return list.map(({ clientX, clientY }) => {
        const [r = 0, g = 0, b = 0] = context.getImageData(Math.round(clientX * scale), Math.round(clientY * scale), 1, 1).data;
        return [r, g, b] as const;
      });
    },
    [png.toString('base64'), points] as const,
  );
}

/** Ground points 3 tiles from the tower, well inside its 4.5-tile range circle, where the circle's fill tints the ground. */
async function insideCirclePoints(page: Page): Promise<ClientPoint[]> {
  const angles = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => (i * Math.PI) / 4);
  return Promise.all(angles.map((a) => screenOf(page, { x: TOWER.x + 3 * Math.cos(a), y: TOWER.y + 3 * Math.sin(a) })));
}

/** Restarts the seeded game and lets it run, so selecting happens in a live game. */
async function openRunning(page: Page): Promise<void> {
  await page.goto('/?debug=1&seed=1');
  await expect(page.locator('#game canvas')).toBeVisible();
  await parkMouse(page);
  await page.evaluate(() => {
    const game = window.__game;
    if (game === undefined) throw new Error('no __game');
    game.restart();
    game.step(120);
  });
  await nextFrames(page);
}

test('the mouse selects the tower, and pause, a grass click, Escape and Restart behave', async ({ page }) => {
  const errors = collectErrors(page);
  await openRunning(page);
  // One view for the whole test: the tower, the grass and the circle's points stay where they are drawn now.
  await lookAt(page, { x: (TOWER.x + GRASS.x) / 2, y: (TOWER.y + GRASS.y) / 2 });
  const tower = await screenOf(page, TOWER);
  const grass = await screenOf(page, GRASS);
  expect(await selectedEntity(page)).toBeNull();

  await test.step('hovering the tower shows the pointer cursor', async () => {
    await moveTo(page, tower);
    await expect.poll(() => cursor(page)).toBe('pointer');
    await moveTo(page, grass);
    await expect.poll(() => cursor(page)).toBe('');
  });

  await test.step('clicking the tower selects it, with its range', async () => {
    await clickAt(page, tower);
    await expect.poll(() => page.evaluate(() => window.__game?.selection() ?? null)).toMatchObject({ ...TOWER, range: 4.5 });
  });
  const selected = await selectedEntity(page);

  await test.step('pausing keeps it selected', async () => {
    await page.getByTestId('hud-pause').click();
    await expect.poll(() => page.evaluate(() => window.__game?.hud().paused)).toBe(true);
    await nextFrames(page);
    expect(await selectedEntity(page)).toBe(selected);
  });

  // Paused, so the frame stands still between the selected and deselected samples.
  const inside = await insideCirclePoints(page);
  await moveTo(page, grass);
  await nextFrames(page);
  const withCircle = await pixelsAt(page, inside);
  await page.screenshot({ path: 'test-results/selection-selected.png' });

  await test.step('clicking empty grass deselects and removes the range circle', async () => {
    await clickAt(page, grass);
    await expect.poll(() => selectedEntity(page)).toBeNull();
    await nextFrames(page);
    const withoutCircle = await pixelsAt(page, inside);
    const tinted = withCircle.filter((pixel, i) => pixel.join() !== withoutCircle[i]?.join());
    expect(tinted.length, `${withCircle.join(' | ')} vs ${withoutCircle.join(' | ')}`).toBeGreaterThanOrEqual(6);
  });

  await test.step('Escape deselects', async () => {
    await clickAt(page, tower);
    await expect.poll(() => selectedEntity(page)).toBe(selected);
    await page.keyboard.press('Escape');
    await expect.poll(() => selectedEntity(page)).toBeNull();
  });

  await test.step('Restart deselects', async () => {
    await clickAt(page, tower);
    await expect.poll(() => selectedEntity(page)).toBe(selected);
    // Click and pause in one task, so the new game is read at a known tick, not after however many frames ran (#368).
    const restarted = await page.evaluate(() => {
      const game = window.__game;
      const button = document.querySelector('[data-testid="hud-restart"]');
      if (game === undefined || !(button instanceof HTMLButtonElement)) throw new Error('no __game or Restart button');
      button.click();
      game.pause();
      return { tick: game.hud().tick, selected: game.selection()?.entity ?? null };
    });
    // Step applying Pause still runs its tick (#53).
    expect(restarted).toEqual({ tick: 1, selected: null });
  });

  expect(errors).toEqual([]);
});

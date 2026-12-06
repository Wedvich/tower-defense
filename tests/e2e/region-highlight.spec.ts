import { expect, test, type Page } from '@playwright/test';
import type {} from '../../src/debug.ts';
import type { Point } from '../../src/sim/index.ts';
import { collectErrors } from './errors.ts';
import { parkMouse } from './mouse.ts';
import { MAP } from './startMap.ts';
import { clickTile, lookAt, nextFrames, screenOf } from './tiles.ts';

// The unlock panel's region outline (#569), production build, seed 1, paused at tick 0 with no enemy on the map. The
// unit test in `worldView.test.ts` drives `WorldView` with an `Overlay` it builds itself; this checks the wiring in
// `main.ts` from the panel's `region` to that `Overlay`, by the canvas pixels a player sees (QA on PR #585).

// `FIRST_MAP`'s 3×3 regions, row-major, with the start in the centre.
const WEST = 3;
const NORTH = 1;
/** The outline is 0.3 tiles wide just inside the region's border: this is the middle of its width. */
const BAND_INSET = 0.15;
/** A tile further in: plain fog whether the outline shows or not. */
const FOG_INSET = 1;
/** Close enough that the 0.3-tile band is many pixels wide, so its middle pixel is clear of its antialiased edges. */
const ZOOM = 2;
/**
 * The fog is dark (every channel well under 80 on both GL backends) and the placeholder outline pale (every channel
 * over 200 on the GPU machine): a pixel whose darkest channel clears this is the outline.
 */
const PALE_MIN_CHANNEL = 150;
/** How far a hidden outline's pixel may be from plain fog a tile further in: the fog's shading varies a little. */
const FOG_CHANNEL_TOLERANCE = 12;
/** A grass tile in the start region, away from the volcano: a click there closes the panel. */
const START_GRASS: Point = { x: 25.5, y: 25.5 };

interface Probe {
  /** On the middle of the outline's band, if it shows. */
  readonly band: Point;
  /** Plain fog of the same region, a tile further in. */
  readonly fog: Point;
  /** Where a click opens the region's panel. */
  readonly click: Point;
}

/** Probes on the region's edge that faces the start region, halfway along it, where no tree or path crosses the band. */
function probe(index: number): Probe {
  const region = MAP.regions[index];
  if (region === undefined) throw new Error(`map has no region ${index}`);
  const mid = region.size / 2;
  if (index === WEST) {
    const edge = region.x + region.size;
    return {
      band: { x: edge - BAND_INSET, y: region.y + mid },
      fog: { x: edge - FOG_INSET, y: region.y + mid },
      click: { x: edge - 4.5, y: region.y + mid - 0.5 },
    };
  }
  if (index === NORTH) {
    const edge = region.y + region.size;
    return {
      band: { x: region.x + mid, y: edge - BAND_INSET },
      fog: { x: region.x + mid, y: edge - FOG_INSET },
      click: { x: region.x + mid - 0.5, y: edge - 4.5 },
    };
  }
  throw new Error(`no probe for region ${index}`);
}

/** The canvas pixel drawn last frame at ground point `point`, as `[r, g, b]`. The view must already be on it. */
async function pixelAt(page: Page, point: Point): Promise<number[]> {
  const { clientX, clientY } = await screenOf(page, point);
  const png = await page.screenshot({ clip: { x: Math.round(clientX), y: Math.round(clientY), width: 1, height: 1 } });
  return page.evaluate(async (base64) => {
    const image = new Image();
    image.src = `data:image/png;base64,${base64}`;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = 1;
    canvas.height = 1;
    const context = canvas.getContext('2d');
    if (context === null) throw new Error('no 2D context');
    context.drawImage(image, 0, 0);
    return [...context.getImageData(0, 0, 1, 1).data.slice(0, 3)];
  }, png.toString('base64'));
}

/** Whether region `index`'s outline is drawn, by its band's pixel against plain fog a tile further in. */
async function expectOutline(page: Page, index: number, shown: boolean): Promise<void> {
  const { band, fog } = probe(index);
  await parkMouse(page);
  await lookAt(page, band, ZOOM);
  await nextFrames(page);
  const bandPixel = await pixelAt(page, band);
  const fogPixel = await pixelAt(page, fog);
  const label = `region ${index}: band ${JSON.stringify(bandPixel)}, fog ${JSON.stringify(fogPixel)}`;
  if (shown) {
    expect(Math.min(...bandPixel), `${label}: the outline shows`).toBeGreaterThanOrEqual(PALE_MIN_CHANNEL);
    return;
  }
  const off = Math.max(...bandPixel.map((channel, i) => Math.abs(channel - (fogPixel[i] ?? -1))));
  expect(off, `${label}: plain fog, no outline`).toBeLessThanOrEqual(FOG_CHANNEL_TOLERANCE);
}

test('the region the unlock panel offers is outlined on the map, and the outline follows the panel and goes when it closes', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await page.goto('/?debug=1&seed=1');
  await expect(page.getByRole('img', { name: 'Minimap' })).toBeVisible();
  await parkMouse(page);
  await page.evaluate(() => {
    const game = window.__game;
    if (game === undefined) throw new Error('no __game');
    game.restart();
    game.pause();
  });
  const panel = page.getByTestId('region-panel');

  await test.step('closed, no region is outlined', async () => {
    await expect(panel).toBeHidden();
    await expectOutline(page, WEST, false);
    await expectOutline(page, NORTH, false);
  });

  await test.step('a click on the west fog opens its panel and outlines the west region only', async () => {
    await clickTile(page, probe(WEST).click);
    await expect(panel).toHaveAttribute('data-region', String(WEST));
    await expectOutline(page, WEST, true);
    await expectOutline(page, NORTH, false);
  });

  await test.step('a click on the north fog switches the panel, and the outline moves with it', async () => {
    await clickTile(page, probe(NORTH).click);
    await expect(panel).toHaveAttribute('data-region', String(NORTH));
    await expectOutline(page, NORTH, true);
    await expectOutline(page, WEST, false);
  });

  await test.step('Escape closes the panel and the outline goes', async () => {
    await page.keyboard.press('Escape');
    await expect(panel).toBeHidden();
    await expectOutline(page, NORTH, false);
  });

  await test.step('a click on the map closes the panel and the outline goes', async () => {
    await clickTile(page, probe(WEST).click);
    await expect(panel).toHaveAttribute('data-region', String(WEST));
    await expectOutline(page, WEST, true);
    await clickTile(page, START_GRASS);
    await expect(panel).toBeHidden();
    await expectOutline(page, WEST, false);
  });

  expect(errors).toEqual([]);
});

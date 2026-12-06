import { expect, type Locator } from '@playwright/test';
import { CAMERA_PITCH } from '../../src/render/camera.ts';
import type { Point } from '../../src/sim/index.ts';
import { minimapProjection, type MutablePoint } from '../../src/ui/minimap.ts';
import { MAP } from './startMap.ts';

// Reading the minimap's canvas in specs: happy-dom has no 2D context, so what it draws is checked here, by pixel.

/** How far a ping colour's channels may be from the stylesheet's: a ring fades by alpha from its first frame on. */
const PING_CHANNEL_TOLERANCE = 32;
/**
 * Device scale a ring test must run at for `RING_CENTRE_TOLERANCE_PX` to mean one tile. At 1 a tile step on the
 * minimap is about 1 backing-store px, so a ring a tile off its point, straight or diagonally, still passed (QA on PR
 * #505).
 */
export const RING_DEVICE_SCALE = 2;
/**
 * How far a ring's centre may land from its point's projection, in backing-store px. At `RING_DEVICE_SCALE` a centred
 * ring lands within about 0.2 px and one a tile off, straight or diagonally, about 2 px or more: this separates the two.
 */
const RING_CENTRE_TOLERANCE_PX = 1.5;
/**
 * Ring pixels needed for its centre to mean anything. Both rings start 3–4 px across and grow from there, so even a
 * ring a frame old covers more than this.
 */
const MIN_RING_PIXELS = 8;
/**
 * Most pixels any group besides the ring may have: a stray dot pixel whose blend with the ring's edge moved near the
 * colour. A ring split into arcs leaves a second group bigger than this, and fails here instead of off-centre.
 */
const MAX_STRAY_PIXELS = 4;

export interface Snapshot {
  /** The whole minimap as drawn last frame. */
  readonly picture: string;
  /** The backing-store pixel under the tile asked for, as `[r, g, b, a]`. */
  readonly pixel: number[];
}

/** Backing-store pixels of `tile` on the minimap, by its projection for the rect it has now. */
export async function minimapPixel(minimap: Locator, tile: Point): Promise<Point> {
  const { width, ratio } = await minimap.evaluate((element) => ({
    width: element.getBoundingClientRect().width,
    ratio: window.devicePixelRatio,
  }));
  const at: MutablePoint = { x: 0, y: 0 };
  minimapProjection(MAP.width, MAP.height, CAMERA_PITCH, width).toMinimap(tile.x, tile.y, at);
  return { x: at.x * ratio, y: at.y * ratio };
}

/**
 * The minimap's picture and its pixel under `tile`, in two round trips (`minimapPixel` reads the rect first): each waits
 * out a software-GL frame (#352).
 */
export async function snapshot(minimap: Locator, tile: Point): Promise<Snapshot> {
  const at = await minimapPixel(minimap, tile);
  return minimap.evaluate(
    (element, { x, y }) => {
      if (!(element instanceof HTMLCanvasElement)) throw new Error('minimap is not a canvas');
      const context = element.getContext('2d');
      if (context === null) throw new Error('minimap has no 2D context');
      const pixel = [...context.getImageData(Math.floor(x), Math.floor(y), 1, 1).data];
      return { picture: element.toDataURL(), pixel };
    },
    { x: at.x, y: at.y },
  );
}

/** A `--minimap-*` colour from the stylesheet, as opaque `[r, g, b, a]`. */
export async function cssColor(minimap: Locator, property: string): Promise<number[]> {
  const value = await minimap.evaluate((element, name) => getComputedStyle(element).getPropertyValue(name), property);
  const hex = /#([0-9a-f]{6})/i.exec(value)?.[1];
  if (hex === undefined) throw new Error(`${property} is not a #rrggbb colour: "${value}"`);
  return [0, 2, 4].map((at) => Number.parseInt(hex.slice(at, at + 2), 16)).concat(255);
}

/** The minimap's pixels near `color` (within `PING_CHANNEL_TOLERANCE` a channel), by backing-store index. */
export async function pixelsNear(minimap: Locator, color: readonly number[]): Promise<{ width: number; pixels: Set<number> }> {
  const { width, pixels } = await minimap.evaluate(
    (element, { color, tolerance }) => {
      if (!(element instanceof HTMLCanvasElement)) throw new Error('minimap is not a canvas');
      const context = element.getContext('2d');
      if (context === null) throw new Error('minimap has no 2D context');
      const { data } = context.getImageData(0, 0, element.width, element.height);
      const near: number[] = [];
      for (let i = 0; i < data.length; i += 4) {
        if ([0, 1, 2].every((c) => Math.abs((data[i + c] ?? -1) - (color[c] ?? -1)) <= tolerance)) near.push(i / 4);
      }
      return { width: element.width, pixels: near };
    },
    { color, tolerance: PING_CHANNEL_TOLERANCE },
  );
  return { width, pixels: new Set(pixels) };
}

type PixelSet = Awaited<ReturnType<typeof pixelsNear>>;

/** The 8-connected groups of `pixels`, by backing-store index in a canvas `width` wide, largest first. */
function groupsOf(pixels: readonly number[], width: number): number[][] {
  const left = new Set(pixels);
  const groups: number[][] = [];
  for (const first of pixels) {
    if (!left.delete(first)) continue;
    const group = [first];
    for (let i = 0; i < group.length; i++) {
      const pixel = group[i] ?? 0;
      const x = pixel % width;
      for (const dy of [-1, 0, 1]) {
        for (const dx of [-1, 0, 1]) {
          if (x + dx < 0 || x + dx >= width) continue;
          const next = pixel + dy * width + dx;
          if (left.delete(next)) group.push(next);
        }
      }
    }
    groups.push(group);
  }
  return groups.sort((a, b) => b.length - a.length);
}

/**
 * Expects the pixels near a ping's colour while it lived (`alive`) and not after it was gone (`gone`), with the game
 * paused in between, to hold a ring centred on `tile`'s projection. The ring is their largest connected group; any other
 * may only be a stray dot pixel near the colour that changed between the two frames too. The ring's centre is its
 * bounding box's, since a ring a few pixels across is drawn thicker on one side than the other, which would pull an
 * average.
 */
export async function expectRingAt(minimap: Locator, alive: PixelSet, gone: PixelSet, tile: Point): Promise<void> {
  const { width } = alive;
  const [ring = [], stray = []] = groupsOf(
    [...alive.pixels].filter((pixel) => !gone.pixels.has(pixel)),
    width,
  );
  expect(ring.length, 'pixels only the ring drew').toBeGreaterThanOrEqual(MIN_RING_PIXELS);
  expect(stray.length, 'the next group after the ring: more than a stray pixel means the ring split into arcs').toBeLessThanOrEqual(
    MAX_STRAY_PIXELS,
  );
  const xs = ring.map((pixel) => pixel % width);
  const ys = ring.map((pixel) => Math.floor(pixel / width));
  // A pixel covers [index, index + 1), so the box runs to one past the last index.
  const centre = { x: (Math.min(...xs) + Math.max(...xs) + 1) / 2, y: (Math.min(...ys) + Math.max(...ys) + 1) / 2 };
  const expected = await minimapPixel(minimap, tile);
  const off = Math.hypot(centre.x - expected.x, centre.y - expected.y);
  expect(off, `ring centred on (${centre.x}, ${centre.y}), tile (${tile.x}, ${tile.y}) at (${expected.x}, ${expected.y})`).toBeLessThan(
    RING_CENTRE_TOLERANCE_PX,
  );
}

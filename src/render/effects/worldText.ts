import { BufferAttribute, BufferGeometry, CanvasTexture, Color, LinearMipmapLinearFilter, Mesh, MeshBasicMaterial, SRGBColorSpace } from 'three';
import { PALETTE } from '../models/palette.ts';
import { TD_DIGITS, TD_POINT, UNITS_PER_EM, type DigitOutline } from './tdDigits.ts';

/**
 * World text (#240, `coin-first-mid` from #225): "TD Digits" (Lilita One's digits) with a dark outline, drawn from one
 * shared glyph atlas. A label is one mesh: every outline quad, then every fill quad, so a neighbour's outline never
 * cuts into a digit.
 */

/** Height of a digit ('0', overshoot included), in tiles: about 21 CSS px at default zoom. */
export const CAP_HEIGHT = 0.36;
/** Outline thickness against the cap height (#225: two-thirds of round one's 0.15). */
export const OUTLINE = 0.1;
/** Coin diameter against the cap height. */
export const COIN_SIZE = 1;
/** Coin edge to number, against the cap height: grows with the outline, so the same sliver of ground shows between them. */
export const COIN_GAP = 0.14 + 2 * OUTLINE;
/** Largest value a label shows; more is clamped. */
export const MAX_VALUE = 9999;
/** Glyphs one number takes at most: four whole digits, the point and the tenth. */
const MAX_NUMBER_GLYPHS = 6;
/** Space between the two numbers of a pair, against the cap height: their outlines keep a clear sliver between them. */
export const PAIR_GAP = 0.5;
/** Drawn over everything (no depth test), so it reads over towers, grunts and both terrains. */
export const TEXT_RENDER_ORDER = 10;

/** Atlas pixels per cap height: sharp at 2× pixel ratio with the punch, on a large window. */
const CAP_PX = 80;
const STROKE_PX = CAP_PX * OUTLINE;
/** Transparent margin around the outline, so filtering and mipmaps never pick up a neighbouring cell. */
const PAD_PX = 3;
const ATLAS_WIDTH = 512;
const ZERO = TD_DIGITS[0];
const CAP_UNITS = ZERO === undefined ? UNITS_PER_EM : ZERO.top;
/** Font units to atlas pixels. */
const PX_PER_UNIT = CAP_PX / CAP_UNITS;
const TILES_PER_PX = CAP_HEIGHT / CAP_PX;
/** Transparent margin of every quad beyond its outline, in tiles (plus under a pixel of rounding at the bottom and right). */
export const QUAD_PAD = PAD_PX * TILES_PER_PX;
const COIN_RADIUS_PX = (CAP_PX * COIN_SIZE) / 2;
/** Fill gradient, top of the cap to the baseline; tinted per label. */
const FILL_TOP = '#ffffff';
const FILL_BOTTOM = '#d4d4d4';

export type GlyphId = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 'point' | 'coin';
export type Layer = 'outline' | 'fill';

/** Texture coordinates of one atlas cell (v up, as Three.js samples a flipped canvas). */
export interface Cell {
  readonly u0: number;
  readonly v0: number;
  readonly u1: number;
  readonly v1: number;
}

/** One glyph in the atlas: both layers' cells, and where its quad sits against the pen (left edge, baseline), in tiles. */
export interface AtlasGlyph {
  readonly id: GlyphId;
  readonly outline: Cell;
  readonly fill: Cell;
  /** Atlas pixels: top-left of the outline cell; the fill cell is the same size. */
  readonly outlineAt: readonly [number, number];
  readonly fillAt: readonly [number, number];
  readonly widthPx: number;
  readonly heightPx: number;
  /** Quad corners against the pen, in tiles. */
  readonly left: number;
  readonly bottom: number;
  readonly width: number;
  readonly height: number;
  /** Pen advance, in tiles. */
  readonly advance: number;
}

interface Box {
  readonly id: GlyphId;
  /** Ink bounds against the pen and baseline, in atlas pixels, y up. */
  readonly left: number;
  readonly bottom: number;
  readonly right: number;
  readonly top: number;
  readonly advance: number;
}

function digitBox(id: GlyphId, digit: DigitOutline): Box {
  return {
    id,
    left: digit.left * PX_PER_UNIT,
    bottom: digit.bottom * PX_PER_UNIT,
    right: digit.right * PX_PER_UNIT,
    top: digit.top * PX_PER_UNIT,
    advance: digit.advance * PX_PER_UNIT,
  };
}

/** Coin centred on the cap's middle, pen at its left edge. */
const COIN_BOX: Box = {
  id: 'coin',
  left: 0,
  bottom: CAP_PX / 2 - COIN_RADIUS_PX,
  right: 2 * COIN_RADIUS_PX,
  top: CAP_PX / 2 + COIN_RADIUS_PX,
  advance: 2 * COIN_RADIUS_PX,
};

const DIGIT_IDS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9] as const;

/** Shelf-packs every glyph's outline and fill cells into rows of ATLAS_WIDTH; pure, so tests run without a DOM. */
function pack(): { readonly glyphs: readonly AtlasGlyph[]; readonly width: number; readonly height: number } {
  const boxes: Box[] = [];
  for (const id of DIGIT_IDS) {
    const digit = TD_DIGITS[id];
    if (digit !== undefined) boxes.push(digitBox(id, digit));
  }
  boxes.push(digitBox('point', TD_POINT));
  boxes.push(COIN_BOX);
  const margin = STROKE_PX + PAD_PX;
  const placed: { box: Box; w: number; h: number; outlineAt: [number, number]; fillAt: [number, number] }[] = [];
  let x = 0;
  let y = 0;
  let rowHeight = 0;
  let width = 0;
  const place = (w: number, h: number): [number, number] => {
    if (x + w > ATLAS_WIDTH) {
      x = 0;
      y += rowHeight;
      rowHeight = 0;
    }
    const at: [number, number] = [x, y];
    x += w;
    width = Math.max(width, x);
    rowHeight = Math.max(rowHeight, h);
    return at;
  };
  for (const box of boxes) {
    const w = Math.ceil(box.right - box.left + 2 * margin);
    const h = Math.ceil(box.top - box.bottom + 2 * margin);
    placed.push({ box, w, h, outlineAt: place(w, h), fillAt: place(w, h) });
  }
  const height = y + rowHeight;
  const cell = ([cx, cy]: readonly [number, number], w: number, h: number): Cell => ({
    u0: cx / width,
    u1: (cx + w) / width,
    v0: 1 - (cy + h) / height,
    v1: 1 - cy / height,
  });
  const glyphs = placed.map(({ box, w, h, outlineAt, fillAt }) => ({
    id: box.id,
    outline: cell(outlineAt, w, h),
    fill: cell(fillAt, w, h),
    outlineAt,
    fillAt,
    widthPx: w,
    heightPx: h,
    left: (box.left - margin) * TILES_PER_PX,
    // Anchored at the ink top: the cell's whole-pixel rounding falls below the ink, as it does in the atlas.
    bottom: (box.top + margin - h) * TILES_PER_PX,
    width: w * TILES_PER_PX,
    height: h * TILES_PER_PX,
    advance: box.advance * TILES_PER_PX,
  }));
  return { glyphs, width, height };
}

/**
 * Every glyph's cells and quad geometry, and the atlas size in pixels. Digit `d` is `ATLAS.glyphs[d]`, then the point
 * (`POINT_INDEX`), the coin last.
 */
export const ATLAS = pack();

function glyph(id: number): AtlasGlyph {
  const found = ATLAS.glyphs[id];
  if (found === undefined) throw new Error(`no glyph ${id}`);
  return found;
}

const POINT_INDEX = 10;
const COIN = glyph(ATLAS.glyphs.length - 1);

function hex(color: number): string {
  return `#${color.toString(16).padStart(6, '0')}`;
}

/** Pen position of the top-left of an atlas cell's glyph: the margin in, from the cell's ink top. */
function pen(at: readonly [number, number], left: number, top: number): [number, number] {
  const margin = STROKE_PX + PAD_PX;
  return [at[0] + margin - left, at[1] + margin + top];
}

function drawDigit(context: CanvasRenderingContext2D, entry: AtlasGlyph, digit: DigitOutline): void {
  const path = new Path2D(digit.path);
  const scale = PX_PER_UNIT;
  const outline = (): void => {
    const [x, y] = pen(entry.outlineAt, digit.left * scale, digit.top * scale);
    context.setTransform(scale, 0, 0, -scale, x, y);
    // lineWidth is in font units under the transform: twice the stroke, half of it outside the glyph.
    context.lineWidth = (2 * STROKE_PX) / scale;
    context.stroke(path);
    context.fill(path);
  };
  context.fillStyle = hex(PALETTE.healthFrame);
  context.strokeStyle = hex(PALETTE.healthFrame);
  outline();
  const [x, y] = pen(entry.fillAt, digit.left * scale, digit.top * scale);
  context.setTransform(scale, 0, 0, -scale, x, y);
  // Font units, y up: the cap's top to the baseline.
  const gradient = context.createLinearGradient(0, CAP_UNITS, 0, 0);
  gradient.addColorStop(0, FILL_TOP);
  gradient.addColorStop(1, FILL_BOTTOM);
  context.fillStyle = gradient;
  context.fill(path);
  context.setTransform(1, 0, 0, 1, 0, 0);
}

/** Flat painted coin: a dark ring in the outline cell; a shaded gold disc with a rim and a stamped diamond in the fill cell. The UI's copy is assets/icons/resource-gold.svg (#389): change both together. */
function drawCoin(context: CanvasRenderingContext2D): void {
  const margin = STROKE_PX + PAD_PX;
  const r = COIN_RADIUS_PX;
  const [ox, oy] = COIN.outlineAt;
  context.fillStyle = hex(PALETTE.healthFrame);
  context.beginPath();
  context.arc(ox + margin + r, oy + margin + r, r + STROKE_PX, 0, Math.PI * 2);
  context.fill();

  const cx = COIN.fillAt[0] + margin + r;
  const cy = COIN.fillAt[1] + margin + r;
  const face = context.createLinearGradient(cx - r, cy - r, cx + r, cy + r);
  face.addColorStop(0, '#fff1b8');
  face.addColorStop(0.45, hex(PALETTE.gold));
  face.addColorStop(1, '#d99a1c');
  context.fillStyle = face;
  context.beginPath();
  context.arc(cx, cy, r, 0, Math.PI * 2);
  context.fill();
  context.strokeStyle = hex(PALETTE.goldDark);
  context.lineWidth = r * 0.12;
  context.beginPath();
  context.arc(cx, cy, r * 0.74, 0, Math.PI * 2);
  context.stroke();
  const d = r * 0.38;
  context.fillStyle = hex(PALETTE.goldDark);
  context.beginPath();
  context.moveTo(cx, cy - d);
  context.lineTo(cx + d * 0.7, cy);
  context.lineTo(cx, cy + d);
  context.lineTo(cx - d * 0.7, cy);
  context.closePath();
  context.fill();
}

let texture: CanvasTexture | null | undefined;

/**
 * The shared atlas texture, drawn on first use. The glyphs are path data, so drawing is synchronous: the first label
 * is never blank or late. Null without a DOM (unit tests), where labels keep their geometry and draw untextured.
 */
export function atlasTexture(): CanvasTexture | null {
  if (texture !== undefined) return texture;
  if (typeof document === 'undefined') {
    texture = null;
    return texture;
  }
  const canvas = document.createElement('canvas');
  canvas.width = ATLAS.width;
  canvas.height = ATLAS.height;
  const context = canvas.getContext('2d');
  if (context === null) {
    texture = null;
    return texture;
  }
  context.lineJoin = 'round';
  for (const id of DIGIT_IDS) {
    const digit = TD_DIGITS[id];
    if (digit !== undefined) drawDigit(context, glyph(id), digit);
  }
  drawDigit(context, glyph(POINT_INDEX), TD_POINT);
  drawCoin(context);
  texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.minFilter = LinearMipmapLinearFilter;
  return texture;
}

/** Most glyphs a label lays out: two numbers. */
const MAX_GLYPHS = 2 * MAX_NUMBER_GLYPHS;
/** Most quads a label draws: an outline and a fill for each glyph and the coin. */
const MAX_QUADS = 2 * (MAX_GLYPHS + 1);

/** Two triangles per quad over its four corners; the same for every label. */
const INDEX = (() => {
  const index = new Uint16Array(MAX_QUADS * 6);
  for (let quad = 0; quad < MAX_QUADS; quad++) {
    const v = quad * 4;
    index.set([v, v + 1, v + 2, v, v + 2, v + 3], quad * 6);
  }
  return new BufferAttribute(index, 1);
})();

const WHITE = new Color(0xffffff);
const LAYERS: readonly Layer[] = ['outline', 'fill'];

/**
 * `value` in tenths, as a label shows it: rounded to one decimal and clamped to 0..MAX_VALUE. A label shows the whole
 * part, then the point and the tenth only when the tenth isn't 0.
 */
export function shownTenths(value: number): number {
  if (Number.isNaN(value)) return 0;
  return Math.min(MAX_VALUE * 10, Math.max(0, Math.round(value * 10)));
}

export interface TextLabel {
  /** One mesh, one draw call. Centred on its origin in the billboard's plane (x right, y up). */
  readonly mesh: Mesh<BufferGeometry, MeshBasicMaterial>;
  /**
   * Lays out `value` as `shownTenths` says, its digits tinted `fill` (the label's own when absent), with the coin first
   * if the label has one. Allocates nothing.
   */
  show(value: number, fill?: number): void;
  /** Lays out two numbers side by side, `PAIR_GAP` apart, each with its own tint; as `show` otherwise. Allocates nothing. */
  showPair(first: number, firstFill: number, second: number, secondFill?: number): void;
}

/**
 * A pooled label's mesh: digits tinted `fill` (the coin keeps its painted colours), "● N" with `coin`. Owns its
 * material, for its fade; the atlas texture and index buffer are shared.
 */
export function createTextLabel(fill: number, coin: boolean): TextLabel {
  const positions = new Float32Array(MAX_QUADS * 4 * 3);
  const uvs = new Float32Array(MAX_QUADS * 4 * 2);
  const colors = new Float32Array(MAX_QUADS * 4 * 3);
  const geometry = new BufferGeometry();
  geometry.setIndex(INDEX);
  const position = new BufferAttribute(positions, 3);
  const uv = new BufferAttribute(uvs, 2);
  const color = new BufferAttribute(colors, 3);
  geometry.setAttribute('position', position);
  geometry.setAttribute('uv', uv);
  geometry.setAttribute('color', color);
  const material = new MeshBasicMaterial({
    map: atlasTexture(),
    vertexColors: true,
    transparent: true,
    depthTest: false,
    depthWrite: false,
  });
  const mesh = new Mesh(geometry, material);
  mesh.name = 'text';
  mesh.renderOrder = TEXT_RENDER_ORDER;
  // Bounds change with every value, and a label is always on screen where it plays.
  mesh.frustumCulled = false;
  /** The laid-out glyphs left to right, as atlas indices, and the tint each takes (0 or 1); reused. */
  const glyphs = new Uint8Array(MAX_GLYPHS);
  const tints = new Uint8Array(MAX_GLYPHS);
  const tint = [new Color(), new Color()] as const;
  let count = 0;
  /** Index of the second number's first glyph, or -1 for a single number. */
  let secondAt = -1;

  /** Appends `value`'s glyphs, as `shownTenths` says, tinted `which`. */
  function append(value: number, which: 0 | 1): void {
    const start = count;
    const shown = shownTenths(value);
    const whole = Math.floor(shown / 10);
    const tenth = shown % 10;
    let digits = 1;
    while (whole >= 10 ** digits) digits++;
    for (let i = 0; i < digits; i++) glyphs[count++] = Math.floor(whole / 10 ** (digits - 1 - i)) % 10;
    if (tenth > 0) {
      glyphs[count++] = POINT_INDEX;
      glyphs[count++] = tenth;
    }
    tints.fill(which, start, count);
  }

  let quads = 0;
  function quad(entry: AtlasGlyph, layer: Layer, penX: number, baseline: number, rgb: Color): void {
    const cell = entry[layer];
    const x0 = penX + entry.left;
    const y0 = baseline + entry.bottom;
    const x1 = x0 + entry.width;
    const y1 = y0 + entry.height;
    let p = quads * 12;
    positions[p++] = x0;
    positions[p++] = y0;
    positions[p++] = 0;
    positions[p++] = x1;
    positions[p++] = y0;
    positions[p++] = 0;
    positions[p++] = x1;
    positions[p++] = y1;
    positions[p++] = 0;
    positions[p++] = x0;
    positions[p++] = y1;
    positions[p] = 0;
    let t = quads * 8;
    uvs[t++] = cell.u0;
    uvs[t++] = cell.v0;
    uvs[t++] = cell.u1;
    uvs[t++] = cell.v0;
    uvs[t++] = cell.u1;
    uvs[t++] = cell.v1;
    uvs[t++] = cell.u0;
    uvs[t] = cell.v1;
    for (let c = quads * 12, end = c + 12; c < end; c += 3) {
      colors[c] = rgb.r;
      colors[c + 1] = rgb.g;
      colors[c + 2] = rgb.b;
    }
    quads++;
  }

  function layout(): void {
    const gap = CAP_HEIGHT * PAIR_GAP;
    let textWidth = secondAt < 0 ? 0 : gap;
    for (let i = 0; i < count; i++) textWidth += glyph(glyphs[i] ?? 0).advance;
    const coinSpan = coin ? CAP_HEIGHT * (COIN_SIZE + COIN_GAP) : 0;
    const left = -(textWidth + coinSpan) / 2;
    const baseline = -CAP_HEIGHT / 2;
    quads = 0;
    for (const layer of LAYERS) {
      if (coin) quad(COIN, layer, left, baseline, WHITE);
      let x = left + coinSpan;
      for (let i = 0; i < count; i++) {
        if (i === secondAt) x += gap;
        const entry = glyph(glyphs[i] ?? 0);
        quad(entry, layer, x, baseline, layer === 'fill' ? tint[tints[i] === 1 ? 1 : 0] : WHITE);
        x += entry.advance;
      }
    }
    geometry.setDrawRange(0, quads * 6);
    position.needsUpdate = true;
    uv.needsUpdate = true;
    color.needsUpdate = true;
  }

  return {
    mesh,
    show(value, valueFill = fill) {
      tint[0].setHex(valueFill);
      count = 0;
      secondAt = -1;
      append(value, 0);
      layout();
    },
    showPair(first, firstFill, second, secondFill = fill) {
      tint[0].setHex(firstFill);
      tint[1].setHex(secondFill);
      count = 0;
      append(first, 0);
      secondAt = count;
      append(second, 1);
      layout();
    },
  };
}

import { BufferAttribute, BufferGeometry, Group, Mesh, MeshBasicMaterial } from 'three';
import { CAMERA_ROTATION } from '../camera.ts';
import { toScene } from '../coords.ts';
import { PALETTE } from '../models/palette.ts';
import { sequence, type Effect } from './effect.ts';

export const DAMAGE_TEXT_SECONDS = 0.8;
/** Label centre: its bottom edge starts just above the grunt health bar (anchor 1.02, bar ~0.16 tall). */
export const DAMAGE_TEXT_HEIGHT = 1.42;
/** Total rise over the lifetime, in tiles; eased out so the number clears the bar in the first few frames. */
const RISE = 0.55;
/** Seed-driven sideways spread (view space), so back-to-back hits on one enemy don't stack. */
const SPREAD_X = 0.3;
const SPREAD_Y = 0.12;
/** Fully opaque until this fraction of the lifetime, then fades linearly to 0. */
const FADE_FROM = 0.45;
/** Starts this much larger and settles to 1: the HotS-style punch. */
const PUNCH = 0.45;
const PUNCH_SECONDS = 0.12;

/**
 * Size relative to #87's first cut (glyph pixel 0.1 tiles), which Martin found a bit big (#114). The one knob for
 * text size: glyphs, outline and digit spacing all scale with it.
 */
export const DAMAGE_TEXT_SIZE = 0.67;
/** One glyph pixel, in tiles. Glyphs are 3 × 5 pixels. */
const PIXEL = 0.1 * DAMAGE_TEXT_SIZE;
const GLYPH_COLUMNS = 3;
const GLYPH_ROWS = 5;
const DIGIT_GAP = 1;
/** Each pixel splits into SUB × SUB cells; the outline is one cell thick (a third of a pixel). */
const SUB = 3;
const MAX_DIGITS = 4;
const MAX_VALUE = 10 ** MAX_DIGITS - 1;

const FILL_COLOR = 0xffef9a;
/** Drawn over everything (no depth test), so it reads over towers, grunts and both terrains. */
const RENDER_ORDER = 10;

// Rows top to bottom, '#' lit.
const GLYPHS = [
  ['###', '#.#', '#.#', '#.#', '###'],
  ['.#.', '##.', '.#.', '.#.', '###'],
  ['###', '..#', '###', '#..', '###'],
  ['###', '..#', '###', '..#', '###'],
  ['#.#', '#.#', '###', '..#', '..#'],
  ['###', '#..', '###', '..#', '###'],
  ['###', '#..', '###', '#.#', '###'],
  ['###', '..#', '..#', '..#', '..#'],
  ['###', '#.#', '###', '#.#', '###'],
  ['###', '#.#', '###', '..#', '###'],
] as const;

/**
 * Quads for every true cell in a `width` × `height` cell grid of `cell` tiles, centred on the glyph,
 * one quad per horizontal run. Fill and outline never overlap, so fading them shows no darker seams.
 */
function gridGeometry(width: number, height: number, cell: number, lit: (column: number, row: number) => boolean): BufferGeometry {
  const positions: number[] = [];
  const left = -(GLYPH_COLUMNS * PIXEL) / 2 - cell;
  const top = (GLYPH_ROWS * PIXEL) / 2 + cell;
  for (let row = 0; row < height; row++) {
    let column = 0;
    while (column < width) {
      if (!lit(column, row)) {
        column++;
        continue;
      }
      const start = column;
      while (column < width && lit(column, row)) column++;
      const x0 = left + start * cell;
      const x1 = left + column * cell;
      const y0 = top - (row + 1) * cell;
      const y1 = top - row * cell;
      positions.push(x0, y0, 0, x1, y0, 0, x1, y1, 0, x0, y0, 0, x1, y1, 0, x0, y1, 0);
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3));
  return geometry;
}

interface DigitGeometry {
  readonly fill: BufferGeometry;
  readonly outline: BufferGeometry;
}

/** Fill and one-cell outline ring for a glyph, on a grid padded by one cell so the ring fits. */
function digitGeometry(rows: readonly string[]): DigitGeometry {
  const width = GLYPH_COLUMNS * SUB + 2;
  const height = GLYPH_ROWS * SUB + 2;
  const fill = (column: number, row: number): boolean => {
    const x = Math.floor((column - 1) / SUB);
    const y = Math.floor((row - 1) / SUB);
    return column >= 1 && row >= 1 && rows[y]?.[x] === '#';
  };
  const outline = (column: number, row: number): boolean => {
    if (fill(column, row)) return false;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) if (fill(column + dx, row + dy)) return true;
    }
    return false;
  };
  const cell = PIXEL / SUB;
  return { fill: gridGeometry(width, height, cell, fill), outline: gridGeometry(width, height, cell, outline) };
}

/** Built once: digit `d`'s geometry is `DIGITS[d]`. Every damage number shares these. */
export const DIGITS: readonly DigitGeometry[] = GLYPHS.map(digitGeometry);

/** Distance between digit centres, in tiles. */
const ADVANCE = (GLYPH_COLUMNS + DIGIT_GAP) * PIXEL;

export interface DamageText extends Effect {
  /** Shows `damage`, rounded and clamped to 0..9999. Allocates nothing. */
  show(damage: number): void;
}

/**
 * `effect.damageText`: the damage of one hit as a chunky pixel number that pops, rises and fades above the enemy.
 * Faces the camera; stays where the hit landed. Each instance owns its two materials (for its fade); the digit
 * geometries are shared. Named parts: `digit` × 4 (fill meshes, unused ones hidden), `label` (the billboard group).
 */
export function createDamageText(): DamageText {
  const object = new Group();
  object.name = 'effect.damageText';
  const label = new Group();
  label.name = 'label';
  label.rotation.copy(CAMERA_ROTATION);
  object.add(label);

  const fillMaterial = new MeshBasicMaterial({ color: FILL_COLOR, transparent: true, depthTest: false, depthWrite: false });
  const outlineMaterial = new MeshBasicMaterial({
    color: PALETTE.healthFrame,
    transparent: true,
    depthTest: false,
    depthWrite: false,
  });
  const fills: Mesh[] = [];
  const outlines: Mesh[] = [];
  for (let i = 0; i < MAX_DIGITS; i++) {
    const fill = new Mesh(DIGITS[0]?.fill, fillMaterial);
    fill.name = 'digit';
    fill.renderOrder = RENDER_ORDER + 1;
    const outline = new Mesh(DIGITS[0]?.outline, outlineMaterial);
    outline.renderOrder = RENDER_ORDER;
    fills.push(fill);
    outlines.push(outline);
    label.add(outline, fill);
  }

  let age = 0;
  let offsetX = 0;
  let offsetY = 0;

  function update(gameSeconds: number): boolean {
    age += gameSeconds;
    const t = age / DAMAGE_TEXT_SECONDS;
    if (t >= 1) return false;
    const eased = 1 - (1 - t) * (1 - t);
    label.position.set(0, RISE * eased, 0);
    label.translateX(offsetX);
    label.translateY(offsetY);
    const punch = age < PUNCH_SECONDS ? 1 + PUNCH * (1 - age / PUNCH_SECONDS) : 1;
    label.scale.setScalar(punch);
    const opacity = t < FADE_FROM ? 1 : 1 - (t - FADE_FROM) / (1 - FADE_FROM);
    fillMaterial.opacity = opacity;
    outlineMaterial.opacity = opacity;
    return true;
  }

  return {
    object,
    update,
    start(x, y, seed) {
      age = 0;
      toScene(x, y, DAMAGE_TEXT_HEIGHT, object.position);
      const random = sequence(seed);
      offsetX = (random() * 2 - 1) * SPREAD_X;
      offsetY = random() * SPREAD_Y;
      update(0);
    },
    show(damage) {
      let value = Math.min(MAX_VALUE, Math.max(0, Math.round(Number.isNaN(damage) ? 0 : damage)));
      let count = 1;
      while (count < MAX_DIGITS && value >= 10 ** count) count++;
      // Fill slots right to left, centring the number on the label's origin.
      for (let i = 0; i < MAX_DIGITS; i++) {
        const fill = fills[i];
        const outline = outlines[i];
        if (fill === undefined || outline === undefined) continue;
        const used = i < count;
        fill.visible = used;
        outline.visible = used;
        if (!used) continue;
        const digit = DIGITS[value % 10];
        value = Math.floor(value / 10);
        if (digit === undefined) continue;
        fill.geometry = digit.fill;
        outline.geometry = digit.outline;
        const x = ((count - 1) / 2 - i) * ADVANCE;
        fill.position.x = x;
        outline.position.x = x;
      }
    },
  };
}

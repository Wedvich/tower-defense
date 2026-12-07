import { describe, expect, it } from 'vitest';
import { glyphText, readLabel, type DrawnQuad } from './readLabel.ts';
import {
  ATLAS,
  atlasTexture,
  CAP_HEIGHT,
  COIN_GAP,
  COIN_SIZE,
  createTextLabel,
  OUTLINE,
  PAIR_GAP,
  type GlyphId,
} from './worldText.ts';

function glyph(id: GlyphId): (typeof ATLAS.glyphs)[number] {
  const found = ATLAS.glyphs.find((entry) => entry.id === id);
  if (found === undefined) throw new Error(`no glyph ${String(id)}`);
  return found;
}

function shown(value: number, coin: boolean): DrawnQuad[] {
  const label = createTextLabel(0xffffff, coin);
  label.show(value);
  return readLabel(label.mesh.geometry);
}

const fills = (quads: readonly DrawnQuad[]): DrawnQuad[] => quads.filter((quad) => quad.layer === 'fill');
const text = (quads: readonly DrawnQuad[]): string => fills(quads).map((quad) => glyphText(quad.glyph)).join('');

/** Left and right edge of the advance boxes, coin included. */
function span(quads: readonly DrawnQuad[]): [number, number] {
  const row = fills(quads);
  const first = row[0];
  const last = row.at(-1);
  if (first === undefined || last === undefined) throw new Error('empty label');
  return [first.pen, last.pen + glyph(last.glyph).advance];
}

describe('world text label', () => {
  it('draws every outline before any fill, one outline per fill', () => {
    const quads = shown(1234, true);
    expect(quads.map((quad) => quad.layer)).toEqual([...Array<string>(5).fill('outline'), ...Array<string>(5).fill('fill')]);
    expect(quads.slice(0, 5).map((quad) => quad.glyph)).toEqual(fills(quads).map((quad) => quad.glyph));
  });

  it('shows multi-digit values most significant first, rounded to one decimal and clamped to 0..9999', () => {
    expect(text(shown(127.4, false))).toBe('127.4');
    expect(text(shown(2.5, false))).toBe('2.5');
    expect(text(shown(0.25, false))).toBe('0.3');
    expect(text(shown(-3, false))).toBe('0');
    expect(text(shown(Number.NaN, false))).toBe('0');
    expect(text(shown(123456, false))).toBe('9999');
    expect(text(shown(9998.94, false))).toBe('9998.9');
    expect(text(shown(9999.94, false))).toBe('9999');
    expect(text(shown(10, true))).toBe('●10');
  });

  it('leaves out the point when the tenth is 0', () => {
    expect(text(shown(5, false))).toBe('5');
    expect(text(shown(4.96, false))).toBe('5');
    expect(text(shown(3.04, false))).toBe('3');
    expect(text(shown(20, false))).toBe('20');
  });

  it('sets the point on the baseline, advancing by its own width', () => {
    const [two, point, five] = fills(shown(2.5, false));
    if (two === undefined || point === undefined || five === undefined) throw new Error('expected 2.5');
    expect(point.glyph).toBe('point');
    expect(point.pen - two.pen).toBeCloseTo(glyph(2).advance, 6);
    expect(five.pen - point.pen).toBeCloseTo(glyph('point').advance, 6);
    // Narrower than any digit, and sitting low: its quad tops out well under the cap.
    expect(glyph('point').advance).toBeLessThan(glyph(1).advance);
    expect(point.y1).toBeLessThan(two.y1 - CAP_HEIGHT / 2);
  });

  it('shows a pair side by side, PAIR_GAP apart, each number in its own tint, centred as one', () => {
    const label = createTextLabel(0xffffff, false);
    label.showPair(2.5, 0xa9bcd6, 12);
    const quads = readLabel(label.mesh.geometry);
    expect(text(quads)).toBe('2.512');
    const row = fills(quads);
    expect(row.map((quad) => quad.tint)).toEqual([0xa9bcd6, 0xa9bcd6, 0xa9bcd6, 0xffffff, 0xffffff]);
    expect(quads.filter((quad) => quad.layer === 'outline').every((quad) => quad.tint === 0xffffff)).toBe(true);
    const [, , five, one] = row;
    expect((one?.pen ?? 0) - ((five?.pen ?? 0) + glyph(5).advance)).toBeCloseTo(CAP_HEIGHT * PAIR_GAP, 6);
    const [left, right] = span(quads);
    expect(left + right).toBeCloseTo(0, 6);
  });

  it('fits the longest pair, and a single number after a pair drops the gap', () => {
    const label = createTextLabel(0xffffff, false);
    label.showPair(9998.9, 0xa9bcd6, 9998.9);
    expect(text(readLabel(label.mesh.geometry))).toBe('9998.99998.9');
    label.show(42);
    const quads = readLabel(label.mesh.geometry);
    expect(text(quads)).toBe('42');
    expect(fills(quads).every((quad) => quad.tint === 0xffffff)).toBe(true);
    const [left, right] = span(quads);
    expect(right - left).toBeCloseTo(glyph(4).advance + glyph(2).advance, 6);
  });

  it('advances each digit by its own width', () => {
    const quads = fills(shown(717, false));
    const [seven, one, sevenAgain] = quads;
    expect((one?.pen ?? 0) - (seven?.pen ?? 0)).toBeCloseTo(glyph(7).advance, 6);
    expect((sevenAgain?.pen ?? 0) - (one?.pen ?? 0)).toBeCloseTo(glyph(1).advance, 6);
    // Lilita's digits are proportional: a 1 is much narrower than a 7.
    expect(glyph(1).advance).toBeLessThan(glyph(7).advance * 0.9);
  });

  it('centres the number on the label, with and without the coin, at every length', () => {
    for (const coin of [false, true]) {
      for (const value of [1, 8, 42, 100, 1111, 9999]) {
        const [left, right] = span(shown(value, coin));
        expect(left + right, `${String(value)}, coin ${String(coin)}`).toBeCloseTo(0, 6);
      }
    }
  });

  it('puts the coin first, a gap of 0.34 cap heights before the number, centred on the digits', () => {
    const quads = fills(shown(8, true));
    const [coin, eight] = quads;
    if (coin === undefined || eight === undefined) throw new Error('expected coin and digit');
    expect(coin.glyph).toBe('coin');
    expect(COIN_GAP).toBeCloseTo(0.14 + 2 * OUTLINE, 6);
    expect(eight.pen - (coin.pen + CAP_HEIGHT * COIN_SIZE)).toBeCloseTo(CAP_HEIGHT * COIN_GAP, 6);
    expect(glyph('coin').advance).toBeCloseTo(CAP_HEIGHT * COIN_SIZE, 6);
    // The coin quad is symmetric about the label's middle, like the digits' cap.
    expect(coin.y0 + coin.y1).toBeCloseTo(0, 6);
  });

  it('draws the digits 0.36 tiles high from the baseline, with an outline of 0.10 of that', () => {
    const [zero] = fills(shown(0, false));
    if (zero === undefined) throw new Error('expected a 0');
    expect(CAP_HEIGHT).toBe(0.36);
    expect(OUTLINE).toBe(0.1);
    // The baseline sits half a cap below the label centre, so the 0's ink top is half a cap above it. Its quad reaches
    // the outline and a few pixels of padding higher.
    const quadTopOverInk = zero.y1 - CAP_HEIGHT / 2;
    expect(quadTopOverInk).toBeGreaterThan(CAP_HEIGHT * OUTLINE);
    expect(quadTopOverInk).toBeLessThan(CAP_HEIGHT * OUTLINE * 1.5);
  });

  it('rewrites the same buffers on every show, so a pooled label allocates nothing', () => {
    const label = createTextLabel(0xffffff, true);
    label.show(5);
    const arrays = ['position', 'uv', 'color'].map((name) => label.mesh.geometry.getAttribute(name).array);
    const index = label.mesh.geometry.getIndex();
    label.show(9999);
    label.show(3);
    expect(['position', 'uv', 'color'].map((name) => label.mesh.geometry.getAttribute(name).array)).toEqual(arrays);
    expect(label.mesh.geometry.getIndex()).toBe(index);
    expect(label.mesh.geometry.drawRange.count).toBe(4 * 6);
    // Every label shares one index buffer.
    expect(createTextLabel(0xffffff, false).mesh.geometry.getIndex()).toBe(index);
  });

  it('tints digit fills and leaves outlines and the painted coin white', () => {
    const label = createTextLabel(0xffc83d, true);
    label.show(2);
    const color = label.mesh.geometry.getAttribute('color');
    const quadColour = (quad: number): number[] => [color.getX(quad * 4), color.getY(quad * 4), color.getZ(quad * 4)];
    // Quads: coin outline, 2 outline, coin fill, 2 fill.
    expect(quadColour(0)).toEqual([1, 1, 1]);
    expect(quadColour(1)).toEqual([1, 1, 1]);
    expect(quadColour(2)).toEqual([1, 1, 1]);
    expect(quadColour(3)).not.toEqual([1, 1, 1]);
  });
});

describe('world text atlas', () => {
  it('packs every glyph cell inside the atlas without overlaps', () => {
    const rects = ATLAS.glyphs.flatMap((entry) => [entry.outline, entry.fill]);
    // Outline and fill for each digit, the point and the coin.
    expect(rects).toHaveLength(24);
    for (const [i, a] of rects.entries()) {
      expect(a.u0).toBeGreaterThanOrEqual(0);
      expect(a.u1).toBeLessThanOrEqual(1);
      expect(a.v0).toBeGreaterThanOrEqual(0);
      expect(a.v1).toBeLessThanOrEqual(1);
      for (const b of rects.slice(i + 1)) {
        const apart = a.u1 <= b.u0 || b.u1 <= a.u0 || a.v1 <= b.v0 || b.v1 <= a.v0;
        expect(apart).toBe(true);
      }
    }
  });

  it('is sized down to what the glyphs use', () => {
    expect(ATLAS.width).toBeLessThanOrEqual(512);
    expect(ATLAS.height).toBeLessThanOrEqual(512);
  });

  it('has no texture without a DOM, and labels still lay out', () => {
    expect(atlasTexture()).toBeNull();
    expect(text(shown(42, true))).toBe('●42');
  });
});

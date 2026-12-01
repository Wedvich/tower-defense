import { Group, Mesh, MeshBasicMaterial, type BufferGeometry } from 'three';
import { CAMERA_ROTATION } from '../camera.ts';
import { toScene } from '../coords.ts';
import { PALETTE } from '../models/palette.ts';
import { ADVANCE, DIGITS, GLYPH_GAP, glyphGeometry, PIXEL, TEXT_RENDER_ORDER } from './damageText.ts';
import { sequence, type Effect } from './effect.ts';

export const GOLD_TEXT_SECONDS = 1.2;
/**
 * Label centre. Below the damage number (1.42), far enough that the killing hit's number and this one don't touch
 * while both punch in: 0.77 tiles of height is 0.63 tiles on screen, against 0.55 for both half heights at full punch.
 * The enemy is gone by now, so the spot is free.
 */
export const GOLD_TEXT_HEIGHT = 0.65;
/** Higher than a damage number's 0.55; with the longer lifetime it never catches up with the number above it. */
const RISE = 0.8;
/** Small seed-driven sideways spread, so kills on one spot don't stack exactly. */
const SPREAD_X = 0.12;
const FADE_FROM = 0.55;
const PUNCH = 0.45;
const PUNCH_SECONDS = 0.12;
const MAX_DIGITS = 4;
const MAX_VALUE = 10 ** MAX_DIGITS - 1;

// Rows top to bottom; '#' fill, 'o' accent.
export const PLUS = glyphGeometry(['...', '.#.', '###', '.#.', '...']);
/** Round coin with a stamped bar, so it can't be read as a 0. */
export const COIN = glyphGeometry(['.###.', '##o##', '##o##', '##o##', '.###.']);
const PLUS_COLUMNS = 3;
const DIGIT_COLUMNS = 3;
const COIN_COLUMNS = 5;
/** Wider than the gap between digits, so the coin reads as an icon, not a 0 ("+20"). */
const COIN_GAP = 2;

export interface GoldText extends Effect {
  /** Shows "+`gold`" and a coin, `gold` rounded and clamped to 0..9999. Allocates nothing. */
  show(gold: number): void;
}

/**
 * `effect.goldText`: the gold a kill paid, as a pixel "+N" and a coin in gold yellow (`PALETTE.gold`), that pops,
 * rises and fades from where the enemy died. Same font, outline and billboarding as `effect.damageText`, drawn over
 * everything like it. Named parts: `label` (the billboard group), `plus`, `digit` × 4 (unused ones hidden), `coin`
 * (fill meshes).
 */
export function createGoldText(): GoldText {
  const object = new Group();
  object.name = 'effect.goldText';
  const label = new Group();
  label.name = 'label';
  label.rotation.copy(CAMERA_ROTATION);
  object.add(label);

  const overlay = { transparent: true, depthTest: false, depthWrite: false } as const;
  const fillMaterial = new MeshBasicMaterial({ color: PALETTE.gold, ...overlay });
  const accentMaterial = new MeshBasicMaterial({ color: PALETTE.goldDark, ...overlay });
  const outlineMaterial = new MeshBasicMaterial({ color: PALETTE.healthFrame, ...overlay });
  const materials = [fillMaterial, accentMaterial, outlineMaterial] as const;

  function slot(name: string, geometry: BufferGeometry | undefined, outlineGeometry: BufferGeometry | undefined): { fill: Mesh; outline: Mesh } {
    const fill = new Mesh(geometry, fillMaterial);
    fill.name = name;
    fill.renderOrder = TEXT_RENDER_ORDER + 1;
    const outline = new Mesh(outlineGeometry, outlineMaterial);
    outline.renderOrder = TEXT_RENDER_ORDER;
    label.add(outline, fill);
    return { fill, outline };
  }

  const plus = slot('plus', PLUS.fill, PLUS.outline);
  const digits = Array.from({ length: MAX_DIGITS }, () => slot('digit', DIGITS[0]?.fill, DIGITS[0]?.outline));
  const coin = slot('coin', COIN.fill, COIN.outline);
  const stamp = new Mesh(COIN.accent, accentMaterial);
  stamp.renderOrder = TEXT_RENDER_ORDER + 1;
  coin.fill.add(stamp);

  let age = 0;
  let offsetX = 0;

  function update(gameSeconds: number): boolean {
    age += gameSeconds;
    const t = age / GOLD_TEXT_SECONDS;
    if (t >= 1) return false;
    const eased = 1 - (1 - t) * (1 - t);
    label.position.set(0, RISE * eased, 0);
    label.translateX(offsetX);
    label.scale.setScalar(age < PUNCH_SECONDS ? 1 + PUNCH * (1 - age / PUNCH_SECONDS) : 1);
    const opacity = t < FADE_FROM ? 1 : 1 - (t - FADE_FROM) / (1 - FADE_FROM);
    for (const material of materials) material.opacity = opacity;
    return true;
  }

  function place(part: { fill: Mesh; outline: Mesh }, x: number): void {
    part.fill.position.x = x;
    part.outline.position.x = x;
  }

  return {
    object,
    update,
    start(x, y, seed) {
      age = 0;
      toScene(x, y, GOLD_TEXT_HEIGHT, object.position);
      offsetX = (sequence(seed)() * 2 - 1) * SPREAD_X;
      update(0);
    },
    show(gold) {
      let value = Math.min(MAX_VALUE, Math.max(0, Math.round(Number.isNaN(gold) ? 0 : gold)));
      let count = 1;
      while (count < MAX_DIGITS && value >= 10 ** count) count++;
      // Lay out "+", digits and coin left to right in pixels, then centre the row on the label's origin.
      const width = PLUS_COLUMNS + GLYPH_GAP + count * (DIGIT_COLUMNS + GLYPH_GAP) - GLYPH_GAP + COIN_GAP + COIN_COLUMNS;
      const left = (-width / 2) * PIXEL;
      place(plus, left + (PLUS_COLUMNS / 2) * PIXEL);
      const firstDigit = left + (PLUS_COLUMNS + GLYPH_GAP + DIGIT_COLUMNS / 2) * PIXEL;
      place(coin, left + (width - COIN_COLUMNS / 2) * PIXEL);
      // Fill slots right to left, so slot 0 is the ones digit.
      for (let i = 0; i < MAX_DIGITS; i++) {
        const part = digits[i];
        if (part === undefined) continue;
        const used = i < count;
        part.fill.visible = used;
        part.outline.visible = used;
        if (!used) continue;
        const digit = DIGITS[value % 10];
        value = Math.floor(value / 10);
        if (digit === undefined) continue;
        part.fill.geometry = digit.fill;
        part.outline.geometry = digit.outline;
        place(part, firstDigit + (count - 1 - i) * ADVANCE);
      }
    },
  };
}

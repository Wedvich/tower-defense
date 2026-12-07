import { Group } from 'three';
import { CAMERA_ROTATION } from '../camera.ts';
import { toScene } from '../coords.ts';
import { PALETTE } from '../models/palette.ts';
import { sequence, type Effect } from './effect.ts';
import { createTextLabel } from './worldText.ts';

export const GOLD_TEXT_SECONDS = 1.2;
/**
 * Label centre. Below the damage number (1.42), far enough that the killing hit's number and this one don't touch
 * while both punch in: #240's taller labels needed 0.62 (was 0.65), 0.63 just touches. The enemy is gone by now, so
 * the spot is free.
 */
export const GOLD_TEXT_HEIGHT = 0.62;
/** Higher than a damage number's 0.55; with the longer lifetime it never catches up with the number above it. */
const RISE = 0.8;
/** Small seed-driven sideways spread, so kills on one spot don't stack exactly. */
const SPREAD_X = 0.12;
const FADE_FROM = 0.55;
const PUNCH = 0.45;
const PUNCH_SECONDS = 0.12;

export interface GoldText extends Effect {
  /** Shows a coin and `gold`, rounded and clamped to 0..9999. Allocates nothing. */
  show(gold: number): void;
  /** Moves the label's centre to `elevation` tiles above the ground, e.g. above a building taller than an enemy. */
  lift(elevation: number): void;
}

/**
 * `effect.goldText`: the gold a kill or a mine's payout paid, as "● N" (#225: coin first, no "+") in gold yellow (`PALETTE.gold`), that
 * pops, rises and fades from where the enemy died, or from above the mine. Same font, outline and billboarding as `effect.damageText`, drawn
 * over everything like it. Named parts: `label` (the billboard group), `text` (its one mesh).
 */
export function createGoldText(): GoldText {
  const object = new Group();
  object.name = 'effect.goldText';
  const label = new Group();
  label.name = 'label';
  label.rotation.copy(CAMERA_ROTATION);
  object.add(label);
  const text = createTextLabel(PALETTE.gold, true);
  label.add(text.mesh);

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
    text.mesh.material.opacity = t < FADE_FROM ? 1 : 1 - (t - FADE_FROM) / (1 - FADE_FROM);
    return true;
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
      // Gold is whole coins: no decimal, unlike damage.
      text.show(Math.round(gold));
    },
    lift(elevation) {
      object.position.y = elevation;
    },
  };
}

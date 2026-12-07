import { Group } from 'three';
import { CAMERA_ROTATION } from '../camera.ts';
import { toScene } from '../coords.ts';
import { ARMOUR_STEEL } from '../models/palette.ts';
import { sequence, type Effect } from './effect.ts';
import { createTextLabel, shownTenths } from './worldText.ts';

export const DAMAGE_TEXT_SECONDS = 0.8;
/**
 * Label centre above a model's `healthBarAnchor`: its bottom edge starts just above the bar (~0.16 tall). One offset for
 * every enemy, so the number follows the bar's height whatever the model's size.
 */
export const DAMAGE_TEXT_ABOVE_BAR = 0.4;
/** Label centre for a target without a bar anchor: where it sits over the grunt's bar (anchor 1.02). */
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

// White, so yellow is free to mean gold (#204).
export const DAMAGE_TEXT_COLOR = 0xffffff;
/** Armour damage (#659): `ARMOUR_STEEL`, as the bar's armour segment, so it reads as armour coming off, apart from health's white. */
export const DAMAGE_TEXT_ARMOUR_COLOR = ARMOUR_STEEL;

/** Whether a hit's health or armour damage shows a number: only above 0 once rounded to one decimal, so never a "0". */
export function showsDamage(amount: number): boolean {
  return shownTenths(amount) > 0;
}

export interface DamageText extends Effect {
  /**
   * Shows a hit's `armour` damage in steel and its `health` damage in white, each only when `showsDamage`, the armour
   * first when both do: the order the hit spent them. One decimal when it isn't whole, clamped to 9999. Allocates
   * nothing.
   */
  show(health: number, armour?: number): void;
  /**
   * Moves the label above a health bar anchored `anchor` tiles up; undefined (no anchor) keeps `DAMAGE_TEXT_HEIGHT`.
   * Set after `start`, before the next frame. Allocates nothing.
   */
  overBar(anchor: number | undefined): void;
}

/**
 * `effect.damageText`: the damage of one hit as outlined numbers (worldText.ts), white for health and steel for armour,
 * that pop, rise and fade above the enemy. Faces the camera; stays where the hit landed. Named parts: `label` (the billboard group), `text` (its one
 * mesh).
 */
export function createDamageText(): DamageText {
  const object = new Group();
  object.name = 'effect.damageText';
  const label = new Group();
  label.name = 'label';
  label.rotation.copy(CAMERA_ROTATION);
  object.add(label);
  const text = createTextLabel(DAMAGE_TEXT_COLOR, false);
  label.add(text.mesh);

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
    text.mesh.material.opacity = t < FADE_FROM ? 1 : 1 - (t - FADE_FROM) / (1 - FADE_FROM);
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
    show(health, armour = 0) {
      const showsArmour = showsDamage(armour);
      if (!showsArmour) text.show(health);
      else if (showsDamage(health)) text.showPair(armour, DAMAGE_TEXT_ARMOUR_COLOR, health);
      else text.show(armour, DAMAGE_TEXT_ARMOUR_COLOR);
    },
    overBar(anchor) {
      object.position.y = anchor === undefined ? DAMAGE_TEXT_HEIGHT : anchor + DAMAGE_TEXT_ABOVE_BAR;
    },
  };
}

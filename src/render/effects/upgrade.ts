import { Group, Mesh, OctahedronGeometry, RingGeometry, TetrahedronGeometry } from 'three';
import { toScene } from '../coords.ts';
import { MATERIALS } from '../models/palette.ts';
import { pop, sequence, type Effect } from './effect.ts';

/** About a second (#634): long enough to catch at ×4, where it lasts ~0.25 s of real time. */
export const UPGRADE_SECONDS = 1;

/** Flash centre: the tower's head (pivot at 0.8, muzzle at 0.95), where the upgrade shows on the model. */
export const UPGRADE_FLASH_HEIGHT = 1;
/** Where the ring ends its climb: clear above `tower.basic.2`'s crown (~1.82), so it frames the whole tower. */
export const UPGRADE_RING_TOP = 2.1;
/** Ring radius at the foot: just outside the plinth's upper step, so it starts as a halo around the tower. */
const RING_START_RADIUS = 0.6;
/** Ring radius at the top: wider than the crown, so the halo above it still reads zoomed out and at ×4. */
const RING_END_RADIUS = 0.4;
const RING_FOOT = 0.05;
const CLOSE_SHARE = 0.3;
/** The flash is quick next to the ring: the buy registers at once, the climb tells what happened. */
const FLASH_SECONDS = 0.45;
/** Flash's share of peak (before squaring) on the first frame, so the upgrade shows from frame one. */
const FIRST_FRAME = 0.7;
const MOTES = 6;
const MOTE_SIZE = 0.09;
const MOTE_RADIUS = 0.42;
/** Motes climb this far over the effect's life, and spin this many radians round the tower. */
const MOTE_RISE = 1.7;
const MOTE_SPIN = 2.2;

// Unit outer radius, flat on the ground, so scale is the radius and y the height.
const ringGeometry = new RingGeometry(0.82, 1, 32).rotateX(-Math.PI / 2);
const flashGeometry = new OctahedronGeometry(0.5);
const moteGeometry = new TetrahedronGeometry(1);

const easeOut = (t: number): number => 1 - (1 - t) ** 2;

/**
 * `effect.upgrade`: a pale flash at the head and a ring of the core's cyan energy climbing the tower from its foot,
 * tightening as it rises past the crown and closing to nothing above it, over about a second, with six motes
 * spiralling up alongside. Cool, upward and debris-free, so it reads as the tower powering up, never as a hit, a death
 * (warm, outward, falling) or an eruption. Unlit and shadowless. Scale and position only. Named parts: `ring`, `flash`, `mote` (each).
 */
export function createUpgrade(): Effect {
  const object = new Group();
  object.name = 'effect.upgrade';
  const ring = new Mesh(ringGeometry, MATERIALS.energy);
  ring.name = 'ring';
  const flash = new Mesh(flashGeometry, MATERIALS.upgradeFlash);
  flash.name = 'flash';
  flash.position.y = UPGRADE_FLASH_HEIGHT;
  const motes = Array.from({ length: MOTES }, () => {
    const mote = new Mesh(moteGeometry, MATERIALS.energy);
    mote.name = 'mote';
    return mote;
  });
  const angles = motes.map(() => 0);
  const lifts = motes.map(() => 0);
  object.add(ring, flash, ...motes);
  let age = 0;

  function update(gameSeconds: number): boolean {
    age += gameSeconds;
    const t = age / UPGRADE_SECONDS;
    if (t >= 1) return false;
    const climb = easeOut(t);
    ring.position.y = RING_FOOT + (UPGRADE_RING_TOP - RING_FOOT) * climb;
    // Full size from frame one, closing over the last 30%, once it is above the crown, so it ends as a point, not a pop.
    const close = Math.min(1, (1 - t) / CLOSE_SHARE);
    ring.scale.setScalar((RING_START_RADIUS + (RING_END_RADIUS - RING_START_RADIUS) * climb) * close);
    flash.scale.setScalar(0.8 * pop(age / FLASH_SECONDS, 0.2, FIRST_FRAME) ** 2);
    const moteScale = MOTE_SIZE * pop(t, 0.2, 0.3);
    for (let i = 0; i < motes.length; i++) {
      const mote = motes[i];
      if (mote === undefined) continue;
      const angle = (angles[i] ?? 0) + MOTE_SPIN * climb;
      mote.position.set(Math.cos(angle) * MOTE_RADIUS, (lifts[i] ?? 0) + MOTE_RISE * climb, Math.sin(angle) * MOTE_RADIUS);
      mote.rotation.set(angle * 2, angle * 3, 0);
      mote.scale.setScalar(moteScale);
    }
    return true;
  }

  return {
    object,
    update,
    start(x, y, seed) {
      age = 0;
      toScene(x, y, 0, object.position);
      const random = sequence(seed);
      const offset = random() * Math.PI * 2;
      for (let i = 0; i < motes.length; i++) {
        angles[i] = offset + (i / MOTES) * Math.PI * 2 + (random() - 0.5) * 0.4;
        lifts[i] = 0.15 + random() * 0.35;
      }
      update(0);
    },
  };
}

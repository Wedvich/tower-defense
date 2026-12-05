import { BoxGeometry, Group, IcosahedronGeometry, Mesh, MeshStandardMaterial, Vector3 } from 'three';
import { HIT_HEIGHT, MUZZLE_HEIGHT } from '../../sim/index.ts';
import { boltPose, launchPitch, muzzleTip } from '../arc.ts';
import { toScene, toSceneYaw } from '../coords.ts';
import { createBolt } from '../models/bolt.ts';
import { PALETTE } from '../models/palette.ts';
import { pop, sequence, type Effect } from './effect.ts';

export const MISS_GRAVITY = 12;
/** Bolt centre height at which its nose (0.13 ahead of centre, pitched ~35–60° down) touches the ground. */
export const MISS_CONTACT_HEIGHT = 0.08;
export const MISS_PUFF_SECONDS = 0.3;

/**
 * Nose-down pitch the bolt is drawn with at the end of its arc (render/arc.ts). It depends on the shot's length, which
 * the event doesn't carry: −31° at 4.5 tiles, −33° at 3, −41° at 1.5. A 3-tile shot's pitch is within a few degrees
 * of every shot but point-blank ones, invisible on the frame the bolt hands over.
 */
const END_PITCH = ((): number => {
  const tower = { x: 0, y: 0 };
  const aim = { x: 3, y: 0 };
  return boltPose(muzzleTip(tower, 0, launchPitch(tower, aim)), aim, 1).pitch;
})();

/** Game seconds from the miss to the falling bolt touching the ground, at `tilesPerSecond` along the ground. */
function dropSeconds(tilesPerSecond: number): number {
  const speed = Math.max(0, tilesPerSecond);
  const fallSpeed = -speed * Math.tan(END_PITCH);
  // Positive root of HIT_HEIGHT - fallSpeed·t - ½g·t² = MISS_CONTACT_HEIGHT.
  const drop = HIT_HEIGHT - MISS_CONTACT_HEIGHT;
  return (Math.sqrt(fallSpeed * fallSpeed + 2 * MISS_GRAVITY * drop) - fallSpeed) / MISS_GRAVITY;
}

/** A miss's whole life in game seconds: the bolt's drop at `tilesPerSecond`, then the puff. */
export function missSeconds(tilesPerSecond: number): number {
  return dropSeconds(tilesPerSecond) + MISS_PUFF_SECONDS;
}

const PUFFS = 3;
const EMBERS = 4;
const EMBER_SIZE = 0.04;
const EMBER_GRAVITY = 7;

const puffGeometry = new IcosahedronGeometry(0.5, 0);
const emberGeometry = new BoxGeometry(EMBER_SIZE, EMBER_SIZE, EMBER_SIZE);
// Grey-brown and lit, so it sits on the ground rather than glowing like `effect.hit`.
const dustMaterial = new MeshStandardMaterial({ color: 0x9c8f78, flatShading: true, roughness: 1, metalness: 0 });
// The bolt's spent energy: its cyan, dimmed and lit, so it is clearly not the hit's unlit sparks.
const emberMaterial = new MeshStandardMaterial({
  color: 0x3d7f88,
  emissive: PALETTE.energy,
  emissiveIntensity: 0.25,
  flatShading: true,
  roughness: 1,
  metalness: 0,
});

/** `effect.miss` with the bolt's flight: set after `start`, before the next frame. */
export interface Miss extends Effect {
  /** Continues the bolt along sim heading `heading` at `speed` tiles per second. Allocates nothing. */
  fly(heading: number, speed: number): void;
}

/**
 * `effect.miss`: a bolt that landed without hitting keeps falling from the end of its arc to the ground, pitching
 * nose-down, then a small dust puff with a few dim embers. No flash, no number, smaller and duller than `effect.hit`,
 * so a wasted shot reads as one. Scale and position only. Named parts: `bolt` (pivot at the bolt's centre, like
 * render/sync.ts draws it), `puff` (each dust puff), `ember` (each ember).
 */
export function createMiss(): Miss {
  const object = new Group();
  object.name = 'effect.miss';
  const bolt = new Group();
  bolt.name = 'bolt';
  const model = createBolt();
  // Its geometry sits at MUZZLE_HEIGHT; shift it so the pivot is the bolt's centre, as render/sync.ts does.
  model.position.y = -MUZZLE_HEIGHT;
  bolt.add(model);
  const puffs = Array.from({ length: PUFFS }, () => {
    const puff = new Mesh(puffGeometry, dustMaterial);
    puff.name = 'puff';
    return puff;
  });
  const puffOffsets = puffs.map(() => new Vector3());
  const embers = Array.from({ length: EMBERS }, () => {
    const ember = new Mesh(emberGeometry, emberMaterial);
    ember.name = 'ember';
    return ember;
  });
  const emberVelocities = embers.map(() => new Vector3());
  object.add(bolt, ...puffs, ...embers);

  let age = 0;
  let dirX = 1;
  let dirZ = 0;
  let speed = 0;
  let fallSpeed = 0;
  /** Game seconds from the start to the bolt touching the ground. */
  let drop = 0;

  function update(gameSeconds: number): boolean {
    age += gameSeconds;
    if (age < drop) {
      const distance = speed * age;
      bolt.position.set(dirX * distance, HIT_HEIGHT - fallSpeed * age - 0.5 * MISS_GRAVITY * age * age, dirZ * distance);
      bolt.rotation.z = Math.atan2(-fallSpeed - MISS_GRAVITY * age, speed);
      bolt.scale.setScalar(1);
      return true;
    }
    const t = (age - drop) / MISS_PUFF_SECONDS;
    if (t >= 1) return false;
    bolt.scale.setScalar(0);
    showPuff(t, age - drop);
    return true;
  }

  function hidePuff(): void {
    for (const puff of puffs) puff.scale.setScalar(0);
    for (const ember of embers) ember.scale.setScalar(0);
  }

  function showPuff(t: number, seconds: number): void {
    // Starts at 0.5 of peak, so the ground point doesn't blink empty when the bolt vanishes.
    const size = 0.16 * pop(t, 0.3, 0.5);
    const landing = speed * drop;
    const groundX = dirX * landing;
    const groundZ = dirZ * landing;
    const spread = 1 + 0.6 * Math.sqrt(t);
    for (let i = 0; i < puffs.length; i++) {
      const puff = puffs[i];
      const offset = puffOffsets[i];
      if (puff === undefined || offset === undefined) continue;
      puff.position.set(groundX + offset.x * spread, 0.03 + 0.06 * t, groundZ + offset.z * spread);
      puff.scale.set(size, size * 0.6, size);
    }
    const emberScale = Math.min(1, (1 - t) * 2.5);
    for (let i = 0; i < embers.length; i++) {
      const ember = embers[i];
      const velocity = emberVelocities[i];
      if (ember === undefined || velocity === undefined) continue;
      const height = Math.max(EMBER_SIZE / 2, velocity.y * seconds - 0.5 * EMBER_GRAVITY * seconds * seconds);
      ember.position.set(groundX + velocity.x * seconds, height, groundZ + velocity.z * seconds);
      ember.scale.setScalar(emberScale);
    }
  }

  function fly(heading: number, tilesPerSecond: number): void {
    age = 0;
    dirX = Math.cos(heading);
    dirZ = Math.sin(heading);
    speed = Math.max(0, tilesPerSecond);
    fallSpeed = -speed * Math.tan(END_PITCH);
    drop = dropSeconds(speed);
    bolt.rotation.set(0, toSceneYaw(heading), END_PITCH);
    // Nothing shows the puff again until the drop ends, so hiding it once per flight is enough.
    hidePuff();
    update(0);
  }

  return {
    object,
    update,
    fly,
    start(x, y, seed) {
      toScene(x, y, 0, object.position);
      const random = sequence(seed);
      const offset = random() * Math.PI * 2;
      for (let i = 0; i < puffOffsets.length; i++) {
        const puffOffset = puffOffsets[i];
        if (puffOffset === undefined) continue;
        const angle = offset + (i / PUFFS) * Math.PI * 2;
        const radius = 0.05 + random() * 0.03;
        puffOffset.set(Math.cos(angle) * radius, 0, Math.sin(angle) * radius);
      }
      for (let i = 0; i < emberVelocities.length; i++) {
        const velocity = emberVelocities[i];
        if (velocity === undefined) continue;
        const angle = offset + ((i + 0.5) / EMBERS) * Math.PI * 2;
        const outward = 0.5 + random() * 0.5;
        velocity.set(Math.cos(angle) * outward, 1 + random() * 0.8, Math.sin(angle) * outward);
      }
      fly(0, 0);
    },
  };
}

import { Group, IcosahedronGeometry, Mesh, MeshBasicMaterial, MeshStandardMaterial, OctahedronGeometry, TetrahedronGeometry, Vector3 } from 'three';
import { toScene } from '../coords.ts';
import { MATERIALS } from '../models/palette.ts';
import { pop, sequence, type Effect } from './effect.ts';

/** Grunt body centre: chunks burst from the middle of the ~0.8-tall model. */
export const DEATH_HEIGHT = 0.35;
export const DEATH_SECONDS = 0.55;

const CHUNKS = 8;
const PUFFS = 4;
const GRAVITY = 9;
const CHUNK_SIZE = 0.09;
/** Flash's share of peak (before squaring) on the first frame, so the kill shows from frame one. */
const FIRST_FRAME = 0.7;

const flashGeometry = new OctahedronGeometry(0.5);
const chunkGeometry = new TetrahedronGeometry(1);
const puffGeometry = new IcosahedronGeometry(0.5, 0);
const flashMaterial = new MeshBasicMaterial({ color: 0xffb347 });
const dustMaterial = new MeshStandardMaterial({ color: 0xd8c8a8, flatShading: true, roughness: 1, metalness: 0 });
// Enemy palette, so the debris reads as the grunt coming apart.
const chunkMaterials = [MATERIALS.enemySkin, MATERIALS.enemySkin, MATERIALS.enemyDark, MATERIALS.enemyAccent] as const;

/**
 * `effect.death`: warm orange flash, eight enemy-coloured chunks thrown up and out under gravity,
 * and a ring of dust puffs rolling outward on the ground. Bigger, warmer and longer than
 * `effect.hit`, so a kill reads differently from a hit at a glance. Scale and position only.
 * Named part: `flash`.
 */
export function createDeath(): Effect {
  const object = new Group();
  object.name = 'effect.death';
  const flash = new Mesh(flashGeometry, flashMaterial);
  flash.name = 'flash';
  flash.position.y = DEATH_HEIGHT;
  const chunks = Array.from({ length: CHUNKS }, (_, i) => {
    const chunk = new Mesh(chunkGeometry, chunkMaterials[i % chunkMaterials.length]);
    chunk.castShadow = true;
    return chunk;
  });
  const velocities = chunks.map(() => new Vector3());
  const spins = chunks.map(() => new Vector3());
  const puffs = Array.from({ length: PUFFS }, () => new Mesh(puffGeometry, dustMaterial));
  const puffDirections = puffs.map(() => new Vector3());
  object.add(flash, ...chunks, ...puffs);
  let age = 0;

  function update(gameSeconds: number): boolean {
    age += gameSeconds;
    const t = age / DEATH_SECONDS;
    if (t >= 1) return false;
    flash.scale.setScalar(0.75 * pop(t, 0.12, FIRST_FRAME) ** 2);
    const chunkScale = CHUNK_SIZE * Math.min(1, (1 - t) * 3);
    for (let i = 0; i < chunks.length; i++) {
      const chunk = chunks[i];
      const velocity = velocities[i];
      const spin = spins[i];
      if (chunk === undefined || velocity === undefined || spin === undefined) continue;
      velocity.y -= GRAVITY * gameSeconds;
      chunk.position.addScaledVector(velocity, gameSeconds);
      if (chunk.position.y < CHUNK_SIZE * 0.5) {
        chunk.position.y = CHUNK_SIZE * 0.5;
        velocity.set(velocity.x * 0.5, Math.abs(velocity.y) * 0.3, velocity.z * 0.5);
      }
      chunk.rotation.x += spin.x * gameSeconds;
      chunk.rotation.y += spin.y * gameSeconds;
      chunk.rotation.z += spin.z * gameSeconds;
      chunk.scale.setScalar(chunkScale);
    }
    const spread = 0.12 + 0.35 * Math.sqrt(t);
    const puffScale = 0.3 * pop(t, 0.3);
    for (let i = 0; i < puffs.length; i++) {
      const puff = puffs[i];
      const direction = puffDirections[i];
      if (puff === undefined || direction === undefined) continue;
      puff.position.set(direction.x * spread, 0.08 + 0.1 * t, direction.z * spread);
      puff.scale.set(puffScale, puffScale * 0.7, puffScale);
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
      for (let i = 0; i < chunks.length; i++) {
        const chunk = chunks[i];
        if (chunk === undefined) continue;
        const angle = offset + (i / CHUNKS) * Math.PI * 2 + (random() - 0.5) * 0.6;
        const speed = 1 + random() * 1.2;
        velocities[i]?.set(Math.cos(angle) * speed, 2.2 + random() * 1.6, Math.sin(angle) * speed);
        spins[i]?.set((random() - 0.5) * 14, (random() - 0.5) * 14, (random() - 0.5) * 14);
        chunk.position.set(0, DEATH_HEIGHT, 0);
        chunk.rotation.set(random() * 3, random() * 3, random() * 3);
      }
      for (let i = 0; i < puffDirections.length; i++) {
        const direction = puffDirections[i];
        if (direction === undefined) continue;
        const angle = offset + ((i + 0.5) / PUFFS) * Math.PI * 2;
        direction.set(Math.cos(angle), 0, Math.sin(angle));
      }
      update(0);
    },
  };
}

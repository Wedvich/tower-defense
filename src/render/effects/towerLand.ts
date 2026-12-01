import { DodecahedronGeometry, Group, IcosahedronGeometry, Mesh, MeshStandardMaterial, TetrahedronGeometry, Vector3 } from 'three';
import { toScene } from '../coords.ts';
import { sequence, pop, type Effect } from './effect.ts';

export const TOWER_LAND_SECONDS = 0.5;

/** Just past `tower.basic`'s plinth foot (0.44 radius), so bits start on open ground, not inside the stone. */
const BASE_RADIUS = 0.46;
const BITS = 10;
const PUFFS = 5;
const GRAVITY = 9;
const BIT_SIZE = 0.07;

const dirtGeometry = new TetrahedronGeometry(1);
const pebbleGeometry = new DodecahedronGeometry(0.8, 0);
const puffGeometry = new IcosahedronGeometry(0.5, 0);
const dirtMaterial = new MeshStandardMaterial({ color: 0x7a5a3a, flatShading: true, roughness: 1, metalness: 0 });
const pebbleMaterial = new MeshStandardMaterial({ color: 0x8e8b82, flatShading: true, roughness: 0.9, metalness: 0 });
const dustMaterial = new MeshStandardMaterial({ color: 0xc9b48e, flatShading: true, roughness: 1, metalness: 0 });

/**
 * `effect.towerLand`: ten dirt clods and pebbles thrown up and out from under the plinth's edge,
 * bouncing once under gravity, and a low ring of dust puffs rolling outward. Same scale as
 * `effect.death`'s debris, but earth-toned, lower and with no flash: weight, not violence.
 * Named parts: `bit` (each clod or pebble), `puff` (each dust puff).
 */
export function createTowerLand(): Effect {
  const object = new Group();
  object.name = 'effect.towerLand';
  const bits = Array.from({ length: BITS }, (_, i) => {
    const pebble = i % 3 === 2;
    const bit = new Mesh(pebble ? pebbleGeometry : dirtGeometry, pebble ? pebbleMaterial : dirtMaterial);
    bit.name = 'bit';
    bit.castShadow = true;
    return bit;
  });
  const sizes = bits.map(() => 0);
  const velocities = bits.map(() => new Vector3());
  const spins = bits.map(() => new Vector3());
  const puffs = Array.from({ length: PUFFS }, () => {
    const puff = new Mesh(puffGeometry, dustMaterial);
    puff.name = 'puff';
    return puff;
  });
  const puffDirections = puffs.map(() => new Vector3());
  object.add(...bits, ...puffs);
  let age = 0;

  function update(gameSeconds: number): boolean {
    age += gameSeconds;
    const t = age / TOWER_LAND_SECONDS;
    if (t >= 1) return false;
    const shrink = Math.min(1, (1 - t) * 3);
    for (let i = 0; i < bits.length; i++) {
      const bit = bits[i];
      const velocity = velocities[i];
      const spin = spins[i];
      const size = (sizes[i] ?? 0) * shrink;
      if (bit === undefined || velocity === undefined || spin === undefined) continue;
      velocity.y -= GRAVITY * gameSeconds;
      bit.position.addScaledVector(velocity, gameSeconds);
      // Only a falling bit bounces: one still rising from its start must keep its launch velocity.
      if (bit.position.y < size * 0.5 && velocity.y < 0) {
        bit.position.y = size * 0.5;
        velocity.set(velocity.x * 0.4, Math.abs(velocity.y) * 0.25, velocity.z * 0.4);
      }
      bit.rotation.x += spin.x * gameSeconds;
      bit.rotation.y += spin.y * gameSeconds;
      bit.rotation.z += spin.z * gameSeconds;
      bit.scale.setScalar(size);
    }
    const spread = BASE_RADIUS + 0.25 * Math.sqrt(t);
    const puffScale = 0.26 * pop(t, 0.25, 0.4);
    for (let i = 0; i < puffs.length; i++) {
      const puff = puffs[i];
      const direction = puffDirections[i];
      if (puff === undefined || direction === undefined) continue;
      puff.position.set(direction.x * spread, 0.05 + 0.08 * t, direction.z * spread);
      puff.scale.set(puffScale, puffScale * 0.6, puffScale);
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
      for (let i = 0; i < bits.length; i++) {
        const bit = bits[i];
        if (bit === undefined) continue;
        const angle = offset + (i / BITS) * Math.PI * 2 + (random() - 0.5) * 0.5;
        const speed = 0.7 + random() * 0.9;
        const cos = Math.cos(angle);
        const sin = Math.sin(angle);
        const size = BIT_SIZE * (0.7 + random() * 0.6);
        sizes[i] = size;
        velocities[i]?.set(cos * speed, 1.4 + random() * 1.4, sin * speed);
        spins[i]?.set((random() - 0.5) * 12, (random() - 0.5) * 12, (random() - 0.5) * 12);
        bit.position.set(cos * BASE_RADIUS, size * 0.5, sin * BASE_RADIUS);
        bit.rotation.set(random() * 3, random() * 3, random() * 3);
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

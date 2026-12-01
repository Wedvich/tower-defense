import { Mesh, OctahedronGeometry } from 'three';
import { MUZZLE_HEIGHT } from '../../sim/index.ts';
import { MATERIALS } from './palette.ts';

// Stretched diamond: a pointed dart along +x.
const boltGeometry = new OctahedronGeometry(0.5).scale(0.26, 0.09, 0.09).translate(0, MUZZLE_HEIGHT, 0);

/**
 * `projectile.bolt`: small glowing cyan dart, 0.26 tiles long along +x.
 * Geometry sits at `MUZZLE_HEIGHT` above the origin, so a bolt placed on the ground at the tower's
 * position starts at the barrel. Unlit and casts no shadow: it's energy.
 */
export function createBolt(): Mesh {
  const bolt = new Mesh(boltGeometry, MATERIALS.energy);
  bolt.name = 'projectile.bolt';
  return bolt;
}

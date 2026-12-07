import { LatheGeometry, Mesh, Vector2 } from 'three';
import { MUZZLE_HEIGHT } from '../../sim/index.ts';
import { MATERIALS } from './palette.ts';

/** Tip to tail along +x. Shorter than the bolt and about twice as thick, so it reads as a blob, not a dart. */
export const DROPLET_LENGTH = 0.22;
export const DROPLET_RADIUS = 0.07;

// Teardrop profile around +y (point at -y, round end at +y), turned so +y points along +x: the round end leads and
// the point trails, as a flung drop stretches.
const H = DROPLET_LENGTH / 2;
const R = DROPLET_RADIUS;
const profile = [
  new Vector2(0, -H),
  new Vector2(R * 0.35, -H * 0.55),
  new Vector2(R * 0.75, -H * 0.1),
  new Vector2(R, H * 0.3),
  new Vector2(R * 0.8, H * 0.7),
  new Vector2(0, H),
];
const dropletGeometry = new LatheGeometry(profile, 6).rotateZ(-Math.PI / 2).translate(0, MUZZLE_HEIGHT, 0);

/**
 * `projectile.acid`: a glowing sickly-green droplet along +x, round end leading and point trailing, `DROPLET_LENGTH`
 * long. Geometry sits at `MUZZLE_HEIGHT` above the origin, as `projectile.bolt`'s does. Unlit in `tower.acid`'s glow
 * colour, so the shot matches the globe and nozzle it comes from. Casts no shadow.
 */
export function createDroplet(): Mesh {
  const droplet = new Mesh(dropletGeometry, MATERIALS.acid);
  droplet.name = 'projectile.acid';
  return droplet;
}

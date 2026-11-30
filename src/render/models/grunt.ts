import { BoxGeometry, ConeGeometry, CylinderGeometry, Group, Mesh, Object3D, type BufferGeometry, type Material } from 'three';
import { MATERIALS } from './palette.ts';

// Built once; every grunt shares these.
const bodyGeometry = new CylinderGeometry(0.2, 0.27, 0.36, 6).translate(0, 0.28, 0);
const headGeometry = new BoxGeometry(0.3, 0.22, 0.3).translate(0.03, 0.56, 0);
const snoutGeometry = new ConeGeometry(0.08, 0.16, 4).rotateZ(-Math.PI / 2).translate(0.24, 0.54, 0);
const eyeGeometry = new BoxGeometry(0.03, 0.06, 0.06);
const hornGeometry = new ConeGeometry(0.05, 0.2, 4);
/** Height of `healthBarAnchor`: a little above the horn tips (~0.84), so a centred bar clears the head. */
export const HEALTH_BAR_ANCHOR_HEIGHT = 1.02;

const footGeometry = new BoxGeometry(0.2, 0.1, 0.11).translate(0.03, 0.05, 0);

function part(geometry: BufferGeometry, material: Material, x = 0, y = 0, z = 0): Mesh {
  const mesh = new Mesh(geometry, material);
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  return mesh;
}

/**
 * `enemy.grunt`: squat warm-red brute, ~0.6 tiles wide, ~0.8 tall.
 * Front (+x) reads from the yellow snout, eyes and forward-swept horns.
 *
 * Named parts:
 * - `healthBarAnchor`: empty node where the centre of the enemy's `indicator.healthbar` goes. Every enemy model has one.
 */
export function createGrunt(): Group {
  const grunt = new Group();
  grunt.name = 'enemy.grunt';

  const leftHorn = part(hornGeometry, MATERIALS.enemyAccent, 0.0, 0.74, -0.1);
  leftHorn.rotation.set(-0.35, 0, -0.6);
  const rightHorn = part(hornGeometry, MATERIALS.enemyAccent, 0.0, 0.74, 0.1);
  rightHorn.rotation.set(0.35, 0, -0.6);

  grunt.add(
    part(footGeometry, MATERIALS.enemyDark, 0, 0, -0.13),
    part(footGeometry, MATERIALS.enemyDark, 0, 0, 0.13),
    part(bodyGeometry, MATERIALS.enemySkin),
    part(headGeometry, MATERIALS.enemySkin),
    part(snoutGeometry, MATERIALS.enemyAccent),
    part(eyeGeometry, MATERIALS.eye, 0.185, 0.61, -0.075),
    part(eyeGeometry, MATERIALS.eye, 0.185, 0.61, 0.075),
    leftHorn,
    rightHorn,
  );

  const healthBarAnchor = new Object3D();
  healthBarAnchor.name = 'healthBarAnchor';
  healthBarAnchor.position.y = HEALTH_BAR_ANCHOR_HEIGHT;
  grunt.add(healthBarAnchor);
  return grunt;
}

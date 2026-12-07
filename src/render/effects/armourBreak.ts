import { BoxGeometry, Group, Mesh, OctahedronGeometry, TetrahedronGeometry, Vector3 } from 'three';
import { toScene } from '../coords.ts';
import { MATERIALS } from '../models/palette.ts';
import { pop, sequence, type Effect } from './effect.ts';
import { TOWARD_CAMERA } from './hit.ts';

/** Long enough for the plates to land and lie a moment, so the break still reads at ×4 (~0.25 s real time). */
export const ARMOUR_BREAK_SECONDS = 1;
/** Plates come off the brute's belly (radius ~0.38, spanning HIT_HEIGHT 0.6): its surface, between these heights. */
export const ARMOUR_BREAK_LOW = 0.45;
export const ARMOUR_BREAK_HIGH = 0.85;
const BELLY_RADIUS = 0.38;
/** The glint is at the belly's centre, pulled this far towards the camera so the body never hides it (see hit.ts). */
const GLINT_HEIGHT = 0.65;
const GLINT_PULL = 0.45;
const GLINT_SECONDS = 0.3;
/** Glint's share of peak (before squaring) on the first frame, so the break shows from frame one. */
const FIRST_FRAME = 0.6;

const PLATES = 6;
const SLAG = 4;
const GRAVITY = 9;
const PLATE_THICKNESS = 0.035;
const SLAG_SIZE = 0.05;
/** Plates and slag shrink away over the last share of the life, after lying on the ground. */
const FADE_SHARE = 0.3;

/**
 * Pieces come off the belly's camera side, in a fan this wide (radians) round it: off the far side, the body hides
 * them until they land, and half the break would play unseen.
 */
const CAMERA_SIDE = Math.atan2(TOWARD_CAMERA.z, TOWARD_CAMERA.x);
const SPREAD = Math.PI * 1.3;

// A plate stands upright on the belly (thin along x), so it falls away like a shed scale, not a thrown chunk.
const plateGeometry = new BoxGeometry(PLATE_THICKNESS, 0.19, 0.16);
const slagGeometry = new TetrahedronGeometry(1);
const glintGeometry = new OctahedronGeometry(0.5);

interface Piece {
  readonly mesh: Mesh;
  readonly velocity: Vector3;
  readonly spin: Vector3;
  /** Height of the piece's centre resting on the ground. */
  readonly rest: number;
}

function piece(mesh: Mesh, rest: number): Piece {
  return { mesh, velocity: new Vector3(), spin: new Vector3(), rest };
}

/** Moves a piece under gravity; on the ground it bounces once, low, then lies still. */
function fall(p: Piece, seconds: number): void {
  const { mesh, velocity, spin } = p;
  velocity.y -= GRAVITY * seconds;
  mesh.position.addScaledVector(velocity, seconds);
  mesh.rotation.x += spin.x * seconds;
  mesh.rotation.y += spin.y * seconds;
  mesh.rotation.z += spin.z * seconds;
  if (mesh.position.y > p.rest) return;
  mesh.position.y = p.rest;
  const bounce = Math.abs(velocity.y) * 0.2;
  velocity.set(velocity.x * 0.4, bounce > 0.4 ? bounce : 0, velocity.z * 0.4);
  spin.multiplyScalar(bounce > 0.4 ? 0.5 : 0);
  if (bounce > 0.4) return;
  // Lying: flat on its broad face, keeping its heading.
  velocity.set(0, 0, 0);
  mesh.rotation.x = 0;
  mesh.rotation.z = Math.PI / 2;
}

/**
 * `effect.armourBreak`: an enemy's armour giving out. A cold steel glint at the belly, six steel plates peeling off the
 * belly's camera side and dropping, tumbling, to lie on the ground, and four bits of dark slag with them, all shrinking
 * away at the end of about a second. Grey metal falling short and low, where `effect.death` throws the enemy's own
 * warm colours high and wide, so the two never read alike. Plays at the enemy's position; it walks on and leaves the plates
 * behind. Plates cast shadows; the glint and slag don't. Scale, position and rotation only.
 * Named parts: `glint`, `plate` (each), `slag` (each).
 */
export function createArmourBreak(): Effect {
  const object = new Group();
  object.name = 'effect.armourBreak';
  const glint = new Mesh(glintGeometry, MATERIALS.armourGlint);
  glint.name = 'glint';
  glint.position.set(0, GLINT_HEIGHT, 0).addScaledVector(TOWARD_CAMERA, GLINT_PULL);
  const plates = Array.from({ length: PLATES }, () => {
    const mesh = new Mesh(plateGeometry, MATERIALS.armourPlate);
    mesh.name = 'plate';
    mesh.castShadow = true;
    return piece(mesh, PLATE_THICKNESS / 2);
  });
  const slag = Array.from({ length: SLAG }, () => {
    const mesh = new Mesh(slagGeometry, MATERIALS.slag);
    mesh.name = 'slag';
    return piece(mesh, SLAG_SIZE / 2);
  });
  const pieces = [...plates, ...slag];
  object.add(glint, ...pieces.map((p) => p.mesh));
  let age = 0;

  function update(gameSeconds: number): boolean {
    age += gameSeconds;
    const t = age / ARMOUR_BREAK_SECONDS;
    if (t >= 1) return false;
    glint.scale.setScalar(0.55 * pop(age / GLINT_SECONDS, 0.25, FIRST_FRAME) ** 2);
    const shrink = Math.min(1, (1 - t) / FADE_SHARE);
    for (const p of plates) {
      fall(p, gameSeconds);
      p.mesh.scale.setScalar(shrink);
    }
    for (const p of slag) {
      fall(p, gameSeconds);
      p.mesh.scale.setScalar(SLAG_SIZE * shrink);
    }
    return true;
  }

  function launch(p: Piece, angle: number, random: () => number): void {
    const out = 0.35 + random() * 0.55;
    p.velocity.set(Math.cos(angle) * out, 0.3 + random() * 0.7, Math.sin(angle) * out);
    p.spin.set((random() - 0.5) * 6, (random() - 0.5) * 3, (random() - 0.5) * 8);
    const height = ARMOUR_BREAK_LOW + random() * (ARMOUR_BREAK_HIGH - ARMOUR_BREAK_LOW);
    p.mesh.position.set(Math.cos(angle) * BELLY_RADIUS, height, Math.sin(angle) * BELLY_RADIUS);
    // Facing out from the belly, as it sat on it.
    p.mesh.rotation.set(0, -angle, 0);
  }

  return {
    object,
    update,
    start(x, y, seed) {
      age = 0;
      toScene(x, y, 0, object.position);
      const random = sequence(seed);
      const centre = CAMERA_SIDE + (random() - 0.5) * 0.6;
      const across = (share: number): number => centre + (share - 0.5) * SPREAD;
      for (const [i, p] of plates.entries()) launch(p, across((i + 0.5 + (random() - 0.5) * 0.5) / PLATES), random);
      for (const [i, p] of slag.entries()) {
        launch(p, across((i + 0.5) / SLAG), random);
        p.mesh.rotation.set(random() * 3, random() * 3, random() * 3);
      }
      update(0);
    },
  };
}

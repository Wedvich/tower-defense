import { BoxGeometry, Group, Mesh, MeshBasicMaterial, OctahedronGeometry, Vector3 } from 'three';
import { CAMERA_ROTATION } from '../camera.ts';
import { toScene } from '../coords.ts';
import { MATERIALS } from '../models/palette.ts';
import { pop, sequence, type Effect } from './effect.ts';

export const HIT_SECONDS = 0.22;

const SPARKS = 5;
/**
 * The impact is the contact point on the body's surface (#267), so half of anything centred on it is inside the body,
 * and all of it is when the bolt hit the far side. Every part is pulled this far towards the camera: the orthographic
 * view draws it at the same spot on screen, but in front of the body. A bit more than the grunt's head is wide (0.3)
 * and about half the brute's belly (0.76), so a far-side hit shows over a grunt and mostly over a brute.
 */
export const HIT_CAMERA_PULL = 0.4;
/**
 * First frame must show at the impact point, or it blinks empty between the bolt vanishing and the flash growing. In
 * front of the body all of the flash shows, so it starts at a bit over half size and still visibly pops.
 */
const FIRST_FRAME = 0.6;
/** Sparks start on the contact point, not around a hidden centre. */
const SPARK_START_RADIUS = 0.03;
const SPARK_SPEED = 2.6;
/** Every spark also flies this fast towards the camera, so the spray fans out of the surface rather than into it. */
const SPARK_OUTWARD = 1.2;
const GRAVITY = 6;

const flashGeometry = new OctahedronGeometry(0.5);
const sparkGeometry = new BoxGeometry(0.06, 0.06, 0.06);
const white = new MeshBasicMaterial({ color: 0xffffff });
/** Unit vector from the scene towards the camera. */
export const TOWARD_CAMERA: Readonly<Vector3> = new Vector3(0, 0, 1).applyEuler(CAMERA_ROTATION);

/** `effect.hit` with the bolt's height at contact: set after `start`, before the next frame. */
export interface Hit extends Effect {
  /** Moves the impact to `elevation` tiles above the ground: the `enemyHit` event's `height`. Allocates nothing. */
  lift(elevation: number): void;
}

/**
 * `effect.hit`: quick cyan-white flash with a few sparks, in the bolt's energy colour, on the enemy's surface where the
 * bolt touched it. Small and short so frequent hits don't clutter the field. Animates by scale and position only: no
 * transparency, no per-instance materials. The root sits on the contact point (on the ground until `lift`); its parts
 * sit `HIT_CAMERA_PULL` towards the camera from it. Named part: `flash`.
 */
export function createHit(): Hit {
  const object = new Group();
  object.name = 'effect.hit';
  const flash = new Mesh(flashGeometry, MATERIALS.energy);
  flash.name = 'flash';
  const core = new Mesh(flashGeometry, white);
  const pull = new Vector3().copy(TOWARD_CAMERA).multiplyScalar(HIT_CAMERA_PULL);
  flash.position.copy(pull);
  core.position.copy(pull);
  const sparks = Array.from({ length: SPARKS }, () => new Mesh(sparkGeometry, MATERIALS.energy));
  const velocities = sparks.map(() => new Vector3());
  object.add(flash, core, ...sparks);
  let age = 0;

  function update(gameSeconds: number): boolean {
    age += gameSeconds;
    const t = age / HIT_SECONDS;
    if (t >= 1) return false;
    flash.scale.setScalar(0.38 * pop(t, 0.25, FIRST_FRAME));
    core.scale.setScalar(0.22 * pop(t, 0.15, FIRST_FRAME));
    for (let i = 0; i < sparks.length; i++) {
      const spark = sparks[i];
      const velocity = velocities[i];
      if (spark === undefined || velocity === undefined) continue;
      velocity.y -= GRAVITY * gameSeconds;
      spark.position.addScaledVector(velocity, gameSeconds);
      spark.scale.setScalar(1 - t);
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
      flash.rotation.y = offset;
      for (let i = 0; i < sparks.length; i++) {
        const spark = sparks[i];
        if (spark === undefined) continue;
        const angle = offset + (i / SPARKS) * Math.PI * 2;
        const speed = SPARK_SPEED * (0.7 + random() * 0.6);
        velocities[i]
          ?.set(Math.cos(angle) * speed, 0.8 + random() * 1.4, Math.sin(angle) * speed)
          .addScaledVector(TOWARD_CAMERA, SPARK_OUTWARD);
        spark.position.set(Math.cos(angle) * SPARK_START_RADIUS, 0, Math.sin(angle) * SPARK_START_RADIUS).add(pull);
      }
      update(0);
    },
    lift(elevation) {
      object.position.y = elevation;
    },
  };
}

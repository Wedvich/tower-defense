import { BoxGeometry, Group, Mesh, MeshBasicMaterial, OctahedronGeometry, Vector3 } from 'three';
import { CAMERA_ROTATION } from '../camera.ts';
import { toScene } from '../coords.ts';
import { MATERIALS } from '../models/palette.ts';
import { pop, sequence, type Effect } from './effect.ts';

export const HIT_SECONDS = 0.22;

const SPARKS = 5;
/** A surface flash starts bright as the bolt disappears, then expands into a short spray. */
const FIRST_FRAME = 0.7;
const SPARK_START_RADIUS = 0.055;
const SPARK_SPEED = 2.8;
const GRAVITY = 6;

const flashGeometry = new OctahedronGeometry(0.5);
const sparkGeometry = new BoxGeometry(0.06, 0.06, 0.06);
// Keep the small contact glint legible when the body's silhouette covers the contact from this angle.
const white = new MeshBasicMaterial({ color: 0xffffff, depthTest: false, depthWrite: false });

interface Hit extends Effect {
  /** Places the burst at the bolt's contact height, in tiles above the ground. */
  lift(height: number): void;
}

/**
 * `effect.hit`: quick cyan-white flash with a few sparks, in the bolt's energy colour.
 * Small and short so frequent hits don't clutter the field. Animates by scale and position
 * only: no transparency, no per-instance materials. Named part: `flash`.
 */
export function createHit(): Hit {
  const object = new Group();
  object.name = 'effect.hit';
  const flash = new Mesh(flashGeometry, MATERIALS.energy);
  flash.name = 'flash';
  const core = new Mesh(flashGeometry, white);
  core.renderOrder = 1;
  const sparks = Array.from({ length: SPARKS }, () => {
    const spark = new Mesh(sparkGeometry, MATERIALS.energy);
    spark.name = 'spark';
    return spark;
  });
  const velocities = sparks.map(() => new Vector3());
  object.add(flash, core, ...sparks);
  let age = 0;

  function update(gameSeconds: number): boolean {
    age += gameSeconds;
    const t = age / HIT_SECONDS;
    if (t >= 1) return false;
    flash.scale.setScalar(0.34 * pop(t, 0.25, FIRST_FRAME));
    core.scale.setScalar(0.18 * pop(t, 0.12, FIRST_FRAME));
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
      flash.rotation.y = random() * Math.PI * 2;
      for (let i = 0; i < sparks.length; i++) {
        const spark = sparks[i];
        const velocity = velocities[i];
        if (spark === undefined || velocity === undefined) continue;
        // Fan up and toward the camera so the sparks peel away from the contact in the isometric view.
        const angle = ((i + random() * 0.6) / SPARKS - 0.5) * Math.PI * 0.85;
        velocity.set(Math.sin(angle), Math.cos(angle), 0.9).applyEuler(CAMERA_ROTATION).normalize();
        spark.position.copy(velocity).multiplyScalar(SPARK_START_RADIUS);
        velocity.multiplyScalar(SPARK_SPEED * (0.8 + random() * 0.4));
      }
      update(0);
    },
    lift(height) {
      object.position.y = height;
    },
  };
}

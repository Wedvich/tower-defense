import { BoxGeometry, Group, Mesh, MeshBasicMaterial, OctahedronGeometry, Vector3 } from 'three';
import { toScene } from '../coords.ts';
import { MATERIALS } from '../models/palette.ts';
import { pop, sequence, type Effect } from './effect.ts';

/** Below bolt flight height (0.95) and grunt head (~0.8): flash lands on the body, not above it. */
export const HIT_HEIGHT = 0.6;
export const HIT_SECONDS = 0.22;

const SPARKS = 5;
/** Share of peak size on the first frame: the flash takes over from the bolt without a blank frame. */
const FIRST_FRAME = 0.6;
const SPARK_SPEED = 2.6;
const GRAVITY = 6;

const flashGeometry = new OctahedronGeometry(0.5);
const sparkGeometry = new BoxGeometry(0.06, 0.06, 0.06);
const white = new MeshBasicMaterial({ color: 0xffffff });

/**
 * `effect.hit`: quick cyan-white flash with a few sparks, in the bolt's energy colour.
 * Small and short so frequent hits don't clutter the field. Animates by scale and position
 * only: no transparency, no per-instance materials. Named part: `flash`.
 */
export function createHit(): Effect {
  const object = new Group();
  object.name = 'effect.hit';
  const flash = new Mesh(flashGeometry, MATERIALS.energy);
  flash.name = 'flash';
  const core = new Mesh(flashGeometry, white);
  const sparks = Array.from({ length: SPARKS }, () => new Mesh(sparkGeometry, MATERIALS.energy));
  const velocities = sparks.map(() => new Vector3());
  object.add(flash, core, ...sparks);
  let age = 0;

  function update(realSeconds: number): boolean {
    age += realSeconds;
    const t = age / HIT_SECONDS;
    if (t >= 1) return false;
    flash.scale.setScalar(0.38 * pop(t, 0.25, FIRST_FRAME));
    core.scale.setScalar(0.22 * pop(t, 0.15, FIRST_FRAME));
    sparks.forEach((spark, i) => {
      const velocity = velocities[i];
      if (velocity === undefined) return;
      velocity.y -= GRAVITY * realSeconds;
      spark.position.addScaledVector(velocity, realSeconds);
      spark.scale.setScalar(1 - t);
    });
    return true;
  }

  return {
    object,
    update,
    start(x, y, seed) {
      age = 0;
      toScene(x, y, HIT_HEIGHT, object.position);
      const random = sequence(seed);
      const offset = random() * Math.PI * 2;
      flash.rotation.y = offset;
      velocities.forEach((velocity, i) => {
        const angle = offset + (i / SPARKS) * Math.PI * 2;
        const speed = SPARK_SPEED * (0.7 + random() * 0.6);
        velocity.set(Math.cos(angle) * speed, 0.8 + random() * 1.4, Math.sin(angle) * speed);
      });
      for (const spark of sparks) spark.position.set(0, 0, 0);
      update(0);
    },
  };
}

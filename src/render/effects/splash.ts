import { Color, CylinderGeometry, Group, IcosahedronGeometry, InstancedMesh, Matrix4, Mesh, MeshBasicMaterial, Quaternion, Vector3 } from 'three';
import { toScene } from '../coords.ts';
import { PALETTE } from '../models/palette.ts';
import { CRATER_LAVA_HEIGHT, CRATER_RIM_HEIGHT } from '../models/volcano.ts';
import { sequence, type Effect } from './effect.ts';

/** Game seconds from the landing to the last drop falling back into the throat: the splash's whole life. */
export const SPLASH_SECONDS = 1.1;

const DROPS = 14;
/** Heavier than the eruption's: the splash is small and quick, so its arcs are steep and short. */
const GRAVITY = 24;
/** Drops leave over this many seconds, so the burst reads as liquid, not one shell. */
const DROP_STAGGER = 0.12;
/** Upward speeds: from the lava, the lowest arc tops out ~1 tile above the rim, the highest ~2. */
const DROP_RISE_MIN = 11.9;
const DROP_RISE_MAX = 14;
/** Outward speeds: slow enough that every drop is still inside the rim when it falls back past it. */
const DROP_SPREAD_MIN = 0.2;
const DROP_SPREAD_MAX = 0.62;
/** Seconds a drop takes to grow to full size out of the lava. */
const DROP_GROW = 0.05;
/** Seconds a drop takes to cool from yellow-white to orange after it leaves. */
const DROP_COOL = 0.7;
/** Every part shrinks to nothing over the last this-many seconds, so nothing pops out. */
const FADE_OUT = 0.2;
/** The spout's top at its tallest, above the lava: a tile over the rim, so it shows from every side. */
const SPOUT_HEIGHT = CRATER_RIM_HEIGHT - CRATER_LAVA_HEIGHT + 1;
const SPOUT_RISE = 0.06;
const SPOUT_HOLD = 0.22;
const SPOUT_FALL = 0.35;

// Unit height with its base on y = 0, so scaling y grows it upwards from the lava. Narrow at the top: a tongue of lava.
const spoutGeometry = new CylinderGeometry(0.1, 0.34, 1, 7, 1, true).translate(0, 0.5, 0);
const dropGeometry = new IcosahedronGeometry(1, 0);
// White, so each drop's instance colour is its colour.
const dropMaterial = new MeshBasicMaterial({ color: 0xffffff });

const HOT = new Color(PALETTE.lavaHot);
const LAVA = new Color(PALETTE.lava);
const NO_ROTATION = new Quaternion();
const scratchMatrix = new Matrix4();
const scratchPosition = new Vector3();
const scratchScale = new Vector3();
const scratchColor = new Color();

interface Drop {
  delay: number;
  size: number;
  readonly velocity: Vector3;
}

/**
 * `effect.splash`: a leaking enemy lands in the crater's lava. A tongue of lava spouts up out of the throat to just over
 * the rim and falls back, and a burst of drops arcs up above the rim and drops back into the crater, cooling from
 * yellow-white to orange. Starts on the lava (`CRATER_LAVA_HEIGHT`) at the crater's centre and lasts `SPLASH_SECONDS`
 * of game time. The rim hides the lava itself from the isometric camera, so everything that reads is above the rim.
 *
 * Two draw calls (the drops are instanced, nothing casts a shadow) and under 300 triangles. Geometries and the drop
 * material are shared; the spout changes colour, so each splash has its own. Named parts: `spout`, `drops`.
 */
export function createSplash(): Effect {
  const object = new Group();
  object.name = 'effect.splash';

  const spoutMaterial = new MeshBasicMaterial({ color: PALETTE.lavaHot });
  const spout = new Mesh(spoutGeometry, spoutMaterial);
  spout.name = 'spout';
  spout.position.y = CRATER_LAVA_HEIGHT;

  const dropMesh = new InstancedMesh(dropGeometry, dropMaterial, DROPS);
  dropMesh.name = 'drops';
  // The drops rise ~4 tiles; a bounding sphere cached at the first frame would cull them mid-flight.
  dropMesh.frustumCulled = false;
  // Writing a colour now makes the program compile with instance colours on the first draw.
  for (let i = 0; i < DROPS; i++) dropMesh.setColorAt(i, HOT);
  const drops: Drop[] = Array.from({ length: DROPS }, () => ({ delay: 0, size: 0, velocity: new Vector3() }));

  object.add(spout, dropMesh);
  let age = 0;

  // Closed-form arcs, not stepped: a drop is in the same place at ×1, ×2 and ×4.
  function updateDrops(fade: number): void {
    for (let i = 0; i < DROPS; i++) {
      const drop = drops[i];
      if (drop === undefined) continue;
      // A drop waiting to leave sits in the lava at size 0 and grows in, so nothing switches on at its launch.
      const t = Math.max(0, age - drop.delay);
      scratchPosition.copy(drop.velocity).multiplyScalar(t);
      scratchPosition.y += CRATER_LAVA_HEIGHT - 0.5 * GRAVITY * t * t;
      // Back under the lava: nothing to draw, and it never pokes out under the cone.
      const sunk = scratchPosition.y < CRATER_LAVA_HEIGHT;
      scratchColor.lerpColors(HOT, LAVA, Math.min(1, t / DROP_COOL));
      dropMesh.setColorAt(i, scratchColor);
      const size = sunk ? 0 : drop.size * Math.min(1, t / DROP_GROW) * fade;
      scratchScale.set(size, size * 1.3, size);
      dropMesh.setMatrixAt(i, scratchMatrix.compose(scratchPosition, NO_ROTATION, scratchScale));
    }
    dropMesh.instanceMatrix.needsUpdate = true;
    if (dropMesh.instanceColor !== null) dropMesh.instanceColor.needsUpdate = true;
  }

  function update(gameSeconds: number): boolean {
    age += gameSeconds;
    if (age >= SPLASH_SECONDS) return false;
    const fade = Math.min(1, (SPLASH_SECONDS - age) / FADE_OUT);

    // Shoots up in a few frames, holds, then sinks back into the lava.
    const rise = Math.min(1, age / SPOUT_RISE);
    const fall = age < SPOUT_HOLD ? 1 : Math.max(0, 1 - (age - SPOUT_HOLD) / SPOUT_FALL);
    const height = SPOUT_HEIGHT * rise * fall;
    // Thresholds off zero, so float noise in summed frame times can't flip a part on the frame it ends.
    spout.visible = height > 0.01;
    spout.scale.set(0.6 + 0.4 * fall, Math.max(height, 1e-3), 0.6 + 0.4 * fall);
    spoutMaterial.color.lerpColors(LAVA, HOT, fall);

    updateDrops(fade);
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
      for (let i = 0; i < DROPS; i++) {
        const drop = drops[i];
        if (drop === undefined) continue;
        // Spread evenly round the throat, then jittered, so the burst is never lopsided.
        const angle = offset + (i / DROPS) * Math.PI * 2 + (random() - 0.5) * 0.6;
        const spread = DROP_SPREAD_MIN + random() * (DROP_SPREAD_MAX - DROP_SPREAD_MIN);
        drop.delay = random() * DROP_STAGGER;
        drop.size = 0.1 + random() * 0.07;
        const rise = DROP_RISE_MIN + random() * (DROP_RISE_MAX - DROP_RISE_MIN);
        drop.velocity.set(Math.cos(angle) * spread, rise, Math.sin(angle) * spread);
      }
      update(0);
    },
  };
}

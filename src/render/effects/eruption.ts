import {
  Color,
  CylinderGeometry,
  Euler,
  Group,
  IcosahedronGeometry,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  OctahedronGeometry,
  Quaternion,
  RingGeometry,
  Vector3,
} from 'three';
import { toScene } from '../coords.ts';
import { PALETTE } from '../models/palette.ts';
import { CRATER_RIM_HEIGHT } from '../models/volcano.ts';
import { pop, sequence, type Effect } from './effect.ts';

/** Game seconds from the blast to the last bomb cooling: the eruption's whole life. */
export const ERUPTION_SECONDS = 2;

const BOMBS = 28;
const PUFFS = 16;
const GRAVITY = 10;
/** Bombs leave over this many seconds, so the blast reads as a burst, not one shell. */
const BOMB_STAGGER = 0.35;
/** Slowest outward speed: at the shortest flight it still clears the cone's foot (`CRATER_FOOT_RADIUS`, ~2.4 tiles). */
const BOMB_SPEED_MIN = 1.7;
const BOMB_SPEED_MAX = 3.4;
const BOMB_RISE_MIN = 5;
const BOMB_RISE_MAX = 6.5;
/** Seconds a bomb takes to grow to full size out of the throat. */
const BOMB_GROW = 0.05;
/** Seconds a landed bomb takes to cool from orange to crust. */
const BOMB_COOL = 0.5;
/** Every part shrinks to nothing over the last this-many seconds, so nothing pops out. */
const FADE_OUT = 0.25;
const PUFF_STAGGER = 0.45;
const PUFF_LIFE = 1.5;
/** The jet starts in the throat, below the rim, so it rises out of the lava rather than off the rim's top. */
const JET_BASE = CRATER_RIM_HEIGHT - 0.5;
const JET_HEIGHT = 3.8;
/** The shock ring's radius at the end of its run: about where the design's future penalty would land (#439, §11). */
const SHOCK_RADIUS = 6;
const SHOCK_SECONDS = 0.9;

const flashGeometry = new OctahedronGeometry(0.5);
// Unit height with its base on y = 0, so scaling y grows it upwards from the throat.
const jetGeometry = new CylinderGeometry(0.2, 0.5, 1, 8, 1, true).translate(0, 0.5, 0);
const bombGeometry = new IcosahedronGeometry(1, 0);
// One subdivision: rounder than the bombs' facets, so ash reads as cloud, not rock.
const puffGeometry = new IcosahedronGeometry(1, 1);
const shockGeometry = new RingGeometry(0.94, 1, 48).rotateX(-Math.PI / 2);
const flashMaterial = new MeshBasicMaterial({ color: PALETTE.lavaHot });
// White, so each bomb's instance colour is its colour.
const bombMaterial = new MeshBasicMaterial({ color: 0xffffff });
const puffMaterial = new MeshStandardMaterial({ color: PALETTE.volcanoAsh, flatShading: true, roughness: 1, metalness: 0 });

const HOT = new Color(PALETTE.lavaHot);
const LAVA = new Color(PALETTE.lava);
const COOL = new Color(PALETTE.lavaCool);
const NO_ROTATION = new Quaternion();
const scratchMatrix = new Matrix4();
const scratchPosition = new Vector3();
const scratchScale = new Vector3();
const scratchColor = new Color();
const scratchEuler = new Euler();

interface Bomb {
  delay: number;
  size: number;
  readonly velocity: Vector3;
  readonly start: Vector3;
  /** Seconds from launch to touching the ground. */
  flight: number;
}

interface Puff {
  delay: number;
  size: number;
  rise: number;
  readonly drift: Vector3;
  /** A turn of its own, so neighbouring puffs never show the same facets. */
  readonly turn: Quaternion;
}

/**
 * `effect.eruption`: the volcano blows. A flash and a lava jet out of the throat, lava bombs thrown out in arcs that
 * land around the cone and cool from yellow-white to crust, a column of ash puffs rising and spreading, and a shock
 * ring rolling out over the ground to ~6 tiles. Starts at the crater's rim (`CRATER_RIM_HEIGHT`) over the event's
 * `(x, y)`, and lasts `ERUPTION_SECONDS` of game time.
 *
 * Five draw calls (bombs and puffs are instanced, nothing casts a shadow) and about 2 k triangles. Geometries and the
 * flash, bomb and ash materials are shared; the jet and the ring fade, so each eruption has its own of those.
 * Named parts: `flash`, `jet`, `bombs`, `ash`, `shock`.
 */
export function createEruption(): Effect {
  const object = new Group();
  object.name = 'effect.eruption';

  const flash = new Mesh(flashGeometry, flashMaterial);
  flash.name = 'flash';
  flash.position.y = CRATER_RIM_HEIGHT + 0.2;

  const jetMaterial = new MeshBasicMaterial({ color: PALETTE.lavaHot });
  const jet = new Mesh(jetGeometry, jetMaterial);
  jet.name = 'jet';
  jet.position.y = JET_BASE;

  const bombMesh = new InstancedMesh(bombGeometry, bombMaterial, BOMBS);
  bombMesh.name = 'bombs';
  // The bombs fly ~6 tiles out; a bounding sphere cached at the first frame would cull them mid-flight.
  bombMesh.frustumCulled = false;
  // Writing a colour now makes the program compile with instance colours on the first draw.
  for (let i = 0; i < BOMBS; i++) bombMesh.setColorAt(i, HOT);
  const bombs: Bomb[] = Array.from({ length: BOMBS }, () => ({
    delay: 0,
    size: 0,
    velocity: new Vector3(),
    start: new Vector3(),
    flight: 0,
  }));

  const ash = new InstancedMesh(puffGeometry, puffMaterial, PUFFS);
  ash.name = 'ash';
  ash.frustumCulled = false;
  const puffs: Puff[] = Array.from({ length: PUFFS }, () => ({
    delay: 0,
    size: 0,
    rise: 0,
    drift: new Vector3(),
    turn: new Quaternion(),
  }));

  const shockMaterial = new MeshBasicMaterial({ color: PALETTE.lava, transparent: true, depthWrite: false });
  const shock = new Mesh(shockGeometry, shockMaterial);
  shock.name = 'shock';
  shock.position.y = 0.04;
  // Under units and bars, like the ground indicators.
  shock.renderOrder = -1;

  object.add(flash, jet, bombMesh, ash, shock);
  let age = 0;

  // Closed-form arcs, not stepped: a bomb is in the same place at ×1, ×2 and ×4.
  function updateBombs(fade: number): void {
    for (let i = 0; i < BOMBS; i++) {
      const bomb = bombs[i];
      if (bomb === undefined) continue;
      // A bomb waiting to launch sits in the throat at size 0 and grows in: nothing switches on, so summed frame
      // times that land a hair either side of its launch pose it the same.
      const flying = Math.max(0, age - bomb.delay);
      const t = Math.min(flying, bomb.flight);
      scratchPosition.copy(bomb.start).addScaledVector(bomb.velocity, t);
      scratchPosition.y -= 0.5 * GRAVITY * t * t;
      const landed = flying >= bomb.flight;
      const cooling = landed ? Math.min(1, (flying - bomb.flight) / BOMB_COOL) : 0;
      if (cooling < 0.5) scratchColor.lerpColors(HOT, LAVA, cooling * 2);
      else scratchColor.lerpColors(LAVA, COOL, cooling * 2 - 1);
      bombMesh.setColorAt(i, scratchColor);
      // Squashed flat once down, like a splat of lava.
      const size = bomb.size * Math.min(1, flying / BOMB_GROW) * fade;
      scratchScale.set(size, landed ? size * 0.45 : size, size);
      bombMesh.setMatrixAt(i, scratchMatrix.compose(scratchPosition, NO_ROTATION, scratchScale));
    }
    bombMesh.instanceMatrix.needsUpdate = true;
    if (bombMesh.instanceColor !== null) bombMesh.instanceColor.needsUpdate = true;
  }

  function updatePuffs(fade: number): void {
    for (let i = 0; i < PUFFS; i++) {
      const puff = puffs[i];
      if (puff === undefined) continue;
      const life = Math.min(1, Math.max(0, (age - puff.delay) / PUFF_LIFE));
      scratchPosition.copy(puff.drift).multiplyScalar(life);
      scratchPosition.y += CRATER_RIM_HEIGHT + 0.2 + puff.rise * life;
      const size = puff.size * (0.35 + 0.65 * Math.sqrt(life)) * Math.min(1, life * 8, (1 - life) * 4) * fade;
      scratchScale.set(size, size * 0.8, size);
      ash.setMatrixAt(i, scratchMatrix.compose(scratchPosition, puff.turn, scratchScale));
    }
    ash.instanceMatrix.needsUpdate = true;
  }

  function update(gameSeconds: number): boolean {
    age += gameSeconds;
    if (age >= ERUPTION_SECONDS) return false;
    const fade = Math.min(1, (ERUPTION_SECONDS - age) / FADE_OUT);

    flash.scale.setScalar(1.6 * pop(age / 0.35, 0.2, 0.6));

    // Shoots up in 0.15 s, holds, then falls back into the throat by 1.1 s.
    const rise = Math.min(1, age / 0.15);
    const fall = age < 0.6 ? 1 : Math.max(0, 1 - (age - 0.6) / 0.5);
    const jetHeight = JET_HEIGHT * rise * fall;
    // Thresholds off zero, so float noise in summed frame times can't flip a part on the frame it ends.
    jet.visible = jetHeight > 0.01;
    jet.scale.set(0.6 + 0.4 * fall, Math.max(jetHeight, 1e-3), 0.6 + 0.4 * fall);
    jetMaterial.color.lerpColors(LAVA, HOT, fall);

    updateBombs(fade);
    updatePuffs(fade);

    const wave = Math.min(1, age / SHOCK_SECONDS);
    // Fast out, slowing: a blast front, not a ripple.
    shock.scale.setScalar(1.5 + (SHOCK_RADIUS - 1.5) * (1 - (1 - wave) ** 3));
    shockMaterial.opacity = 0.65 * (1 - wave);
    shockMaterial.color.lerpColors(HOT, LAVA, wave);
    shock.visible = shockMaterial.opacity > 0.01;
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
      for (let i = 0; i < BOMBS; i++) {
        const bomb = bombs[i];
        if (bomb === undefined) continue;
        // Spread evenly round the crater, then jittered, so no side of the volcano is ever bare.
        const angle = offset + (i / BOMBS) * Math.PI * 2 + (random() - 0.5) * 0.5;
        const speed = BOMB_SPEED_MIN + random() * (BOMB_SPEED_MAX - BOMB_SPEED_MIN);
        bomb.delay = random() * BOMB_STAGGER;
        bomb.size = 0.14 + random() * 0.14;
        const rise = BOMB_RISE_MIN + random() * (BOMB_RISE_MAX - BOMB_RISE_MIN);
        bomb.velocity.set(Math.cos(angle) * speed, rise, Math.sin(angle) * speed);
        bomb.start.set(Math.cos(angle) * 0.3, CRATER_RIM_HEIGHT, Math.sin(angle) * 0.3);
        // Until its centre is half its size above the ground: it rests on the ground, not in it.
        const drop = CRATER_RIM_HEIGHT - bomb.size * 0.5;
        bomb.flight = (bomb.velocity.y + Math.sqrt(bomb.velocity.y ** 2 + 2 * GRAVITY * drop)) / GRAVITY;
      }
      for (let i = 0; i < PUFFS; i++) {
        const puff = puffs[i];
        if (puff === undefined) continue;
        const angle = random() * Math.PI * 2;
        const drift = 0.5 + random() * 0.8;
        puff.delay = (i / PUFFS) * PUFF_STAGGER;
        puff.size = 0.55 + random() * 0.4;
        puff.rise = 2.4 + random() * 1.2;
        puff.drift.set(Math.cos(angle) * drift, 0, Math.sin(angle) * drift);
        puff.turn.setFromEuler(scratchEuler.set(random() * 3, random() * 3, random() * 3));
      }
      update(0);
    },
  };
}

import { Float32BufferAttribute, IcosahedronGeometry, Matrix4, Mesh, OctahedronGeometry, type BufferGeometry } from 'three';
import { muzzleTip } from '../arc.ts';
import { toScene, toSceneYaw } from '../coords.ts';
import { FinishPartsMaterial, mergeParts, type Part } from '../models/merge.ts';
import { FINISHES } from '../models/palette.ts';
import { sequence, type Effect } from './effect.ts';

export const MUZZLE_SECONDS = 0.2;

/** A blob of the puff in barrel space (+x along the barrel, origin at the muzzle tip), at its first and last frame. */
interface Blob {
  readonly color: number;
  readonly unlit: boolean;
  readonly from: readonly [x: number, y: number, z: number, radius: number];
  readonly to: readonly [x: number, y: number, z: number, radius: number];
}

// Pale smoke with a teal cast, and a hot teal-white core: the bolt's energy colour, so it reads as the same shot.
const SMOKE = 0xdfeef0;
const SMOKE_TINT = 0xb9e6ea;
const CORE = 0xc9fbff;

/**
 * A ring of smoke around the barrel's axis with a little forward reach, so the bolt leaves through its open middle
 * instead of being hidden; two smaller wisps drift ahead off-axis. The core is a short flash right at the tip that has
 * shrunk to nothing by the end. Radii are under `effect.hit`'s 0.19-radius flash.
 */
const BLOBS: readonly Blob[] = [
  { color: CORE, unlit: true, from: [0.02, 0, 0, 0.1], to: [0.05, 0, 0, 0] },
  ...[0, 1, 2, 3, 4].map((i): Blob => {
    const angle = (i / 5) * Math.PI * 2;
    const [y, z] = [Math.cos(angle), Math.sin(angle)];
    return {
      color: i % 2 === 0 ? SMOKE : SMOKE_TINT,
      unlit: false,
      from: [0.03, y * 0.06, z * 0.06, 0.07],
      to: [0.07 + 0.03 * (i % 2), y * 0.1, z * 0.1, 0.035],
    };
  }),
  { color: SMOKE, unlit: false, from: [0.08, 0.05, 0.02, 0.055], to: [0.18, 0.07, 0.03, 0.03] },
  { color: SMOKE_TINT, unlit: false, from: [0.08, -0.04, -0.04, 0.05], to: [0.17, -0.06, -0.05, 0.025] },
];

const smokeShape = new IcosahedronGeometry(1, 0);
const coreShape = new OctahedronGeometry(1);

function placed(blob: Blob, end: boolean): Part {
  const [x, y, z, radius] = end ? blob.to : blob.from;
  return {
    geometry: blob.unlit ? coreShape : smokeShape,
    color: blob.color,
    finish: blob.unlit ? FINISHES.unlit : FINISHES.flat,
    matrix: new Matrix4().makeTranslation(x, y, z).multiply(new Matrix4().makeScale(radius, radius, radius)),
  };
}

/**
 * One merged geometry for the whole puff, with its last frame as a morph target: every blob drifts out and shrinks in
 * place on the GPU, so a puff stays one mesh and one draw call however its blobs move.
 */
function buildPuff(): BufferGeometry {
  const geometry = mergeParts(BLOBS.map((blob) => placed(blob, false)));
  const end = mergeParts(BLOBS.map((blob) => placed(blob, true)));
  geometry.morphAttributes.position = [new Float32BufferAttribute(end.getAttribute('position').array, 3)];
  end.dispose();
  geometry.computeBoundingSphere();
  return geometry;
}

const puffGeometry = buildPuff();
// Its own instance: a morphing mesh compiles another program, and the towers' material should keep one.
const puffMaterial = new FinishPartsMaterial();

/** `effect.muzzle` with the shot's barrel: set after `start`, before the next frame. */
export interface Muzzle extends Effect {
  /** Points the puff along the barrel of a tower at the `start` position: sim heading `angle`, barrel `pitch`. */
  aim(angle: number, pitch: number): void;
}

/**
 * `effect.muzzle`: a small, quick puff at the muzzle tip on every shot, to sell the barrel's recoil. Starts at the
 * tip of the barrel at rest (render/arc.ts `muzzleTip`), where the bolt leaves. Smaller and quicker than `effect.hit`,
 * pale with a teal core. One mesh with no shadows; animates by morph influence and scale only.
 */
export function createMuzzle(): Muzzle {
  const object = new Mesh(puffGeometry, puffMaterial);
  object.name = 'effect.muzzle';
  // Yaw, then pitch, then the seed's roll about the barrel's own axis.
  object.rotation.order = 'YZX';
  const influences = [0];
  object.morphTargetInfluences = influences;
  let age = 0;
  let towerX = 0;
  let towerY = 0;
  let size = 1;

  function update(gameSeconds: number): boolean {
    age += gameSeconds;
    const t = age / MUZZLE_SECONDS;
    if (t >= 1) return false;
    // Fast out, slow settle: most of the burst happens in the first frames, like a shot.
    influences[0] = 1 - (1 - t) * (1 - t);
    // Swells a little as it leaves the tip; the morph does the shrinking.
    object.scale.setScalar(size * (1 + 0.4 * Math.sqrt(t)));
    return true;
  }

  function aim(angle: number, pitch: number): void {
    const tip = muzzleTip({ x: towerX, y: towerY }, angle, pitch);
    toScene(tip.x, tip.y, tip.height, object.position);
    object.rotation.y = toSceneYaw(angle);
    object.rotation.z = pitch;
  }

  return {
    object,
    update,
    aim,
    start(x, y, seed) {
      age = 0;
      towerX = x;
      towerY = y;
      const random = sequence(seed);
      object.rotation.x = random() * Math.PI * 2;
      size = 0.9 + random() * 0.2;
      aim(0, 0);
      update(0);
    },
  };
}

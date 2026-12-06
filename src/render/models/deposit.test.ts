import { Box3, Color, Mesh, Raycaster, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { CAMERA_ROTATION } from '../camera.ts';
import { createModel } from './index.ts';
import { PALETTE } from './palette.ts';

function deposit(): Mesh {
  const object = createModel('deposit.gold');
  if (!(object instanceof Mesh)) throw new Error('deposit.gold is not a single mesh');
  object.updateMatrixWorld(true);
  return object;
}

const GOLD_TONES = [PALETTE.gold, PALETTE.goldDark, PALETTE.goldSoil].map((hex) => new Color(hex));
const ORE_TONES = [PALETTE.gold, PALETTE.goldDark].map((hex) => new Color(hex));

/** Vertex colours are float32 copies of the palette's, so compare with a tolerance. */
const isOneOf = (color: Color, tones: readonly Color[]): boolean =>
  tones.some((tone) => Math.abs(color.r - tone.r) + Math.abs(color.g - tone.g) + Math.abs(color.b - tone.b) < 1e-4);

/** The colour of the first surface each of a grid of parallel rays from the game camera's direction hits. */
function seenFromCamera(mesh: Mesh): Color[] {
  const forward = new Vector3(0, 0, -1).applyEuler(CAMERA_ROTATION);
  const right = new Vector3(1, 0, 0).applyEuler(CAMERA_ROTATION);
  const up = new Vector3(0, 1, 0).applyEuler(CAMERA_ROTATION);
  const color = mesh.geometry.getAttribute('color');
  const raycaster = new Raycaster();
  const seen: Color[] = [];
  const STEPS = 40;
  for (let i = 0; i <= STEPS; i++) {
    for (let j = 0; j <= STEPS; j++) {
      const origin = forward
        .clone()
        .multiplyScalar(-5)
        .addScaledVector(right, -0.6 + (1.2 * i) / STEPS)
        .addScaledVector(up, -0.6 + (1.2 * j) / STEPS);
      raycaster.set(origin, forward);
      const face = raycaster.intersectObject(mesh)[0]?.face;
      if (face == null) continue;
      seen.push(new Color().fromBufferAttribute(color, face.a));
    }
  }
  return seen;
}

describe('deposit.gold', () => {
  it('is a low outcrop: rooted in the ground and under half a grunt tall', () => {
    const box = new Box3().setFromObject(createModel('deposit.gold'));
    const grunt = new Box3().setFromObject(createModel('enemy.grunt'));

    expect(box.min.y).toBeLessThanOrEqual(0);
    expect(box.min.y).toBeGreaterThan(-0.1);
    expect(box.max.y).toBeGreaterThan(0.1);
    expect(box.max.y).toBeLessThan(grunt.getSize(new Vector3()).y / 2);
  });

  it('sits inside its tile', () => {
    const box = new Box3().setFromObject(deposit());

    for (const bound of [box.min.x, box.min.z, box.max.x, box.max.z]) expect(Math.abs(bound)).toBeLessThan(0.5);
  });

  // #600: at the default zoom it read as a grey rock. From the camera, most of what shows must be gold, and the ore
  // itself must outweigh the stone it sits in.
  it('reads as gold from the game camera', () => {
    const seen = seenFromCamera(deposit());
    const gold = seen.filter((color) => isOneOf(color, GOLD_TONES)).length;
    const ore = seen.filter((color) => isOneOf(color, ORE_TONES)).length;
    const stone = seen.length - gold;

    expect(seen.length).toBeGreaterThan(100);
    expect(gold / seen.length).toBeGreaterThan(0.6);
    expect(ore).toBeGreaterThan(stone);
  });
});

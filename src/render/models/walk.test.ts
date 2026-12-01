import { BoxGeometry, Mesh, type Object3D } from 'three';
import { describe, expect, it } from 'vitest';
import { bruteWalkPose, setBruteWalkPhase } from './brute.ts';
import { setWalkPhase, walkPose } from './grunt.ts';
import { createModel } from './index.ts';
import { buildWalkerGeometry, poseWalker, type Gait, type WalkPose } from './walk.ts';

/**
 * `gaitPose` as it was on `main` before #189, frozen with the walkers' gaits from then, so the allocation-free
 * `poseWalker` is held to the exact pose every walker drew before it, extended with the waddle (#213). Guards those
 * changes only; it isn't the gait spec. A deliberate gait change extends this reference or deletes it, never "fixes"
 * it to match.
 */
function mainGaitPose(gait: Gait, phase: number): WalkPose {
  const fraction = (value: number): number => value - Math.floor(value);
  const reach = gait.stride / 4;
  const foot = (cycle: number): { x: number; y: number } => {
    if (cycle < 0.5) return { x: reach - gait.stride * cycle, y: 0 };
    const swing = (cycle - 0.5) * 2;
    return { x: -reach + reach * (1 - Math.cos(Math.PI * swing)), y: gait.footLift * Math.sin(Math.PI * swing) };
  };
  const cycle = fraction(phase);
  return {
    left: foot(cycle),
    right: foot(fraction(cycle + 0.5)),
    bob: gait.bodyBob * Math.sin(2 * Math.PI * cycle) ** 2,
    // #213: lean over the planted foot, left (-z) first.
    sway: -((gait.waddle * Math.PI) / 180) * Math.sin(2 * Math.PI * cycle),
  };
}

const MAIN_GRUNT_GAIT: Gait = { stride: 0.8, footLift: 0.08, bodyBob: 0.015, waddle: 6, hipHeight: 0.12 };
const MAIN_BRUTE_GAIT: Gait = { stride: 1.1, footLift: 0.1, bodyBob: 0.03, waddle: 4, hipHeight: 0.3 };

function influencesOf(pose: WalkPose): number[] {
  return [pose.left.x, pose.left.y, pose.right.x, pose.right.y, pose.bob, pose.sway];
}

// Every step of a few cycles, both halves' edges, negative phases and phases far down a long path.
const PHASES = [
  ...Array.from({ length: 1001 }, (_, i) => i / 250 - 2),
  0.5,
  0.4999999,
  0.5000001,
  1,
  -0.5,
  1e-12,
  123.456,
  98765.4321,
];

const WALKERS = [
  { id: 'enemy.grunt', gait: MAIN_GRUNT_GAIT, pose: walkPose, setPhase: setWalkPhase },
  { id: 'enemy.brute', gait: MAIN_BRUTE_GAIT, pose: bruteWalkPose, setPhase: setBruteWalkPhase },
] as const;

function mesh(model: Object3D): Mesh {
  if (!(model instanceof Mesh)) throw new Error(`${model.name} is not a single mesh`);
  return model;
}

describe.each(WALKERS)('posing $id', ({ id, gait, pose, setPhase }) => {
  it('sets exactly the influences main drew and its pose reader returns, at every phase', () => {
    const model = mesh(createModel(id));
    for (const phase of PHASES) {
      setPhase(model, phase);
      const expected = influencesOf(mainGaitPose(gait, phase));
      expect(model.morphTargetInfluences, `phase ${phase}`).toEqual(expected);
      expect(influencesOf(pose(phase)), `phase ${phase}`).toEqual(expected);
    }
  });

  it('writes into the same influences array every frame', () => {
    const model = mesh(createModel(id));
    const influences = model.morphTargetInfluences;
    for (const phase of PHASES) setPhase(model, phase);
    expect(model.morphTargetInfluences).toBe(influences);
    expect(influences).toHaveLength(6);
  });
});

describe('a gait without a waddle', () => {
  it('gets no sway target and poses only the feet and bob', () => {
    const box = new BoxGeometry(0.2, 0.1, 0.1);
    const gait: Gait = { ...MAIN_GRUNT_GAIT, waddle: 0 };
    const part = { geometry: box, color: 0 };
    const geometry = buildWalkerGeometry(gait, part, part, [part]);
    expect(geometry.morphAttributes.position).toHaveLength(5);
    const model = new Mesh(geometry);
    model.name = 'test.walker';
    for (const phase of PHASES) poseWalker(model, 'test.walker', gait, phase);
    expect(model.morphTargetInfluences).toHaveLength(5);
  });
});

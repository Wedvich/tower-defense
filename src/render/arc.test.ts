import { describe, expect, it } from 'vitest';
import {
  BARREL_PITCH_MAX,
  BARREL_PITCH_MIN,
  BARREL_PITCH_RATE,
  BOLT_ARC_APEX_RATIO,
  boltPose,
  easePitch,
  launchPitch,
  muzzleTip,
  type Pose,
} from './arc.ts';
import { HIT_HEIGHT } from './effects/hit.ts';
import { BARREL_LENGTH, BARREL_PIVOT_OFFSET, MUZZLE_HEIGHT } from './models/tower.ts';

const DEG = Math.PI / 180;
const TOWER = { x: 2, y: 3 };

describe('muzzleTip', () => {
  it('sits BARREL_LENGTH along the pitched barrel from the pivot, along the sim heading', () => {
    const level = muzzleTip(TOWER, 0, 0);
    expect(level.x).toBeCloseTo(TOWER.x + BARREL_PIVOT_OFFSET + BARREL_LENGTH, 12);
    expect(level.y).toBeCloseTo(TOWER.y, 12);
    expect(level.height).toBeCloseTo(MUZZLE_HEIGHT, 12);

    // π/2 faces sim +y; a raised barrel pulls the tip in and up.
    const raised = muzzleTip(TOWER, Math.PI / 2, 20 * DEG);
    expect(raised.x).toBeCloseTo(TOWER.x, 12);
    expect(raised.y).toBeCloseTo(TOWER.y + BARREL_PIVOT_OFFSET + BARREL_LENGTH * Math.cos(20 * DEG), 12);
    expect(raised.height).toBeCloseTo(MUZZLE_HEIGHT + BARREL_LENGTH * Math.sin(20 * DEG), 12);
    expect(raised).toMatchObject({ yaw: Math.PI / 2, pitch: 20 * DEG });
  });
});

describe('launchPitch', () => {
  it("is the launch angle of the standard arc from the pitched barrel's own muzzle tip", () => {
    for (const range of [2, 3.5, 4]) {
      const pitch = launchPitch(TOWER, { x: TOWER.x + range, y: TOWER.y });
      const tip = muzzleTip(TOWER, 0, pitch);
      const distance = TOWER.x + range - tip.x;
      expect(Math.tan(pitch)).toBeCloseTo((HIT_HEIGHT - tip.height) / distance + 4 * BOLT_ARC_APEX_RATIO, 9);
    }
  });

  it('points nose up at tower range, flattening as the target gets closer, within the barrel limits', () => {
    const far = launchPitch(TOWER, { x: TOWER.x, y: TOWER.y + 4 });
    const near = launchPitch(TOWER, { x: TOWER.x, y: TOWER.y + 2 });
    expect(far).toBeGreaterThan(15 * DEG);
    expect(far).toBeLessThan(25 * DEG);
    expect(near).toBeLessThan(far);
    expect(launchPitch(TOWER, { x: TOWER.x + 0.3, y: TOWER.y })).toBe(BARREL_PITCH_MIN);
    expect(launchPitch(TOWER, { x: TOWER.x + 100, y: TOWER.y })).toBeLessThanOrEqual(BARREL_PITCH_MAX);
  });
});

describe('easePitch', () => {
  it('moves at most BARREL_PITCH_RATE per second towards the target, landing on it, and holds over no time', () => {
    expect(easePitch(0, 1, 0.01)).toBeCloseTo(BARREL_PITCH_RATE * 0.01, 12);
    expect(easePitch(1, 0, 0.01)).toBeCloseTo(1 - BARREL_PITCH_RATE * 0.01, 12);
    expect(easePitch(0.1, 0.2, 1)).toBe(0.2);
    expect(easePitch(0.1, 0.2, 0)).toBe(0.1);
    expect(easePitch(0.1, 0.2, -1)).toBe(0.1);
  });
});

describe('boltPose', () => {
  const launch: Pose = { ...muzzleTip(TOWER, 0, 18 * DEG) };
  const aim = { x: TOWER.x + 4, y: TOWER.y };

  it('starts at the launch pose and lands on the aim at HIT_HEIGHT', () => {
    const start = boltPose(launch, aim, 0);
    expect(start.x).toBeCloseTo(launch.x, 12);
    expect(start.y).toBeCloseTo(launch.y, 12);
    expect(start.height).toBeCloseTo(launch.height, 12);
    expect(start.yaw).toBeCloseTo(launch.yaw, 12);
    expect(start.pitch).toBeCloseTo(launch.pitch, 12);

    const end = boltPose(launch, aim, 1);
    expect(end.x).toBeCloseTo(aim.x, 12);
    expect(end.y).toBeCloseTo(aim.y, 12);
    expect(end.height).toBeCloseTo(HIT_HEIGHT, 12);
    expect(end.pitch).toBeLessThan(0);
  });

  it('arcs above the straight line, pitching along its own height curve', () => {
    const distance = aim.x - launch.x;
    const mid = boltPose(launch, aim, 0.5);
    expect(mid.height).toBeGreaterThan((launch.height + HIT_HEIGHT) / 2 + 0.2);

    const h = 1e-6;
    for (const p of [0.1, 0.4, 0.7, 0.95]) {
      const slope = (boltPose(launch, aim, p + h).height - boltPose(launch, aim, p - h).height) / (2 * h * distance);
      expect(boltPose(launch, aim, p).pitch).toBeCloseTo(Math.atan(slope), 6);
    }
  });

  it('flies the straight line to the aim seen from above, whatever the launch yaw', () => {
    const skewed = { ...launch, yaw: 9 * DEG };
    for (const p of [0, 0.01, 0.3, 0.7, 1]) {
      const pose = boltPose(skewed, aim, p);
      expect(pose.y).toBeCloseTo(aim.y, 12);
      expect(pose.x).toBeCloseTo(launch.x + (aim.x - launch.x) * p, 12);
      expect(pose.yaw).toBeCloseTo(0, 12);
    }
  });

  it('sits on the aim at HIT_HEIGHT over no distance', () => {
    expect(boltPose(launch, launch, 0.5)).toMatchObject({ x: launch.x, y: launch.y, height: HIT_HEIGHT });
  });
});

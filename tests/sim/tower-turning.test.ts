import { beforeAll, describe, expect, it } from 'vitest';
import { Pitch, Projectile, Tower } from '../../src/sim/components.ts';
import { DT, TOWER_AIM_TOLERANCE, TOWER_FIRE_INTERVAL_TICKS, TOWER_PITCH_TOLERANCE, TOWER_TURN_RATE } from '../../src/sim/config.ts';
import { createWorld, Facing, Position, selectHud, setupGame, step, type Entity } from '../../src/sim/index.ts';
import { launchPitch } from '../../src/sim/utils/launch.ts';
import { LONG_TEST_TIMEOUT_MS } from '../support/timeouts.ts';

// Acceptance criteria from #34, seed 1 and default config, over 20 minutes of game time.
// Leak rate is checked only for sanity, in mvp.test.ts (#176); balance bounds come back when balance work starts.
const SEED = 1;
const TWENTY_MINUTES = 72_000;
// Tolerance for float error in angle arithmetic, far below a visible difference.
const EPSILON = 1e-9;

/** Signed shortest turn from `from` to `to`. Written here so the test doesn't check the sim's helper against itself. */
function shortestTurn(from: number, to: number): number {
  return ((((to - from) % (2 * Math.PI)) + 3 * Math.PI) % (2 * Math.PI)) - Math.PI;
}

type TickRecord = {
  tick: number;
  facingBefore: number;
  facing: number;
  /** Heading from the tower to its aim (where it leads its target, #109) after the step, or null with no target. */
  targetHeading: number | null;
  readyToFire: boolean;
  /** Whether the barrel is at its launch pitch for the aim after the step (#166): TowerFire also waits for the tilt. */
  pitched: boolean;
  shots: { facing: number; targetHeading: number | null }[];
};

function headingFrom(from: { x: number; y: number }, to: { x: number; y: number }): number {
  return Math.atan2(to.y - from.y, to.x - from.x);
}

function record(): TickRecord[] {
  const world = createWorld({ seed: SEED });
  setupGame(world);
  const [towerRow] = [...world.query(Tower, Position, Facing)];
  if (towerRow === undefined) throw new Error('no tower');
  const [towerEntity, tower, towerPosition, towerFacing] = towerRow;
  const barrel = world.get(towerEntity, Pitch);
  const seenBolts = new Set<Entity>();
  const records: TickRecord[] = [];

  for (let i = 0; i < TWENTY_MINUTES; i++) {
    const facingBefore = towerFacing.angle;
    step(world);
    const { tick } = selectHud(world);
    const targetHeading = tower.aim === null ? null : headingFrom(towerPosition, tower.aim);

    const shots: TickRecord['shots'] = [];
    for (const [bolt, projectile, facing] of world.query(Projectile, Facing)) {
      if (seenBolts.has(bolt)) continue;
      seenBolts.add(bolt);
      shots.push({ facing: facing.angle, targetHeading: headingFrom(towerPosition, { x: projectile.landX, y: projectile.landY }) });
    }

    records.push({
      tick,
      facingBefore,
      facing: towerFacing.angle,
      targetHeading,
      readyToFire: tower.nextFireTick <= tick,
      pitched: barrel !== undefined && tower.aim !== null && Math.abs(barrel.angle - launchPitch(towerPosition, tower.aim, barrel.angle)) <= TOWER_PITCH_TOLERANCE + EPSILON,
      shots,
    });
  }
  return records;
}

function isAligned(facing: number, targetHeading: number | null): boolean {
  return targetHeading !== null && Math.abs(shortestTurn(facing, targetHeading)) <= TOWER_AIM_TOLERANCE + EPSILON;
}

describe('tower turning (#34)', () => {
  let records: TickRecord[] = [];
  beforeAll(() => {
    records = record();
  }, LONG_TEST_TIMEOUT_MS);

  it('turns the tower by at most its turn rate each tick, always the short way round', () => {
    const maxStep = TOWER_TURN_RATE * DT;
    for (const { tick, facingBefore, facing, targetHeading } of records) {
      const turned = shortestTurn(facingBefore, facing);
      expect(Math.abs(turned), `tick ${tick}`).toBeLessThanOrEqual(maxStep + EPSILON);
      if (targetHeading === null || turned === 0) continue;
      // The short way: same direction as the shortest turn towards where the target is.
      expect(Math.sign(turned), `tick ${tick}`).toBe(Math.sign(shortestTurn(facingBefore, targetHeading)));
    }
  });

  it('takes several ticks to swing round on its biggest retarget, without firing', () => {
    const maxStep = TOWER_TURN_RATE * DT;
    // Found rather than pinned to a tick, so a change to enemy speed or spawn timing only moves it.
    const retarget = records.reduce((best, entry) => (turnNeeded(entry) > turnNeeded(best) ? entry : best));
    expect(turnNeeded(retarget)).toBeGreaterThan(Math.PI / 2);
    // The target walks on during the turn, towards the tower's facing or away from it, so the turn ends on the first
    // aligned tick rather than at a count worked out from the start. Since waves (#274) seed 1's biggest retarget has a
    // target walking into the turn, which ends it a few ticks early.
    const aligned = records.find(({ tick, facing, targetHeading }) => tick >= retarget.tick && isAligned(facing, targetHeading));
    if (aligned === undefined) throw new Error(`never aligned after the retarget on tick ${retarget.tick}`);
    expect(aligned.tick - retarget.tick).toBeGreaterThan(5);
    const turning = records.filter(({ tick }) => tick >= retarget.tick && tick < aligned.tick);
    for (const { tick, facingBefore, facing, shots } of turning) {
      // Turning flat out the whole way, and holding fire until it faces its aim.
      expect(Math.abs(shortestTurn(facingBefore, facing)), `tick ${tick}`).toBeCloseTo(maxStep, 9);
      expect(shots, `tick ${tick}`).toEqual([]);
    }
  });

  it('never fires a bolt unless the tower faces its aim, and the bolt flies along the line to where it lands', () => {
    const shots = records.flatMap(({ tick, facing, shots }) => shots.map((shot) => ({ tick, towerFacing: facing, ...shot })));
    expect(shots.length).toBeGreaterThan(500);
    for (const { tick, towerFacing, facing, targetHeading } of shots) {
      expect(facing, `tick ${tick}`).toBeCloseTo(targetHeading ?? Number.NaN, 12);
      expect(isAligned(towerFacing, targetHeading), `tick ${tick}`).toBe(true);
    }
  });

  it('fires on the first aligned tick when its cooldown ran out while it was still turning', () => {
    let lastShot = -Infinity;
    let delayed = 0;
    for (const [index, { tick, facing, targetHeading, readyToFire, pitched, shots }] of records.entries()) {
      // Aligned and pitched with the cooldown over after a step means TowerFire skipped a shot it owed.
      expect(readyToFire && isAligned(facing, targetHeading) && pitched, `tick ${tick}`).toBe(false);
      if (shots.length === 0) continue;
      if (tick - lastShot > TOWER_FIRE_INTERVAL_TICKS && Number.isFinite(lastShot)) {
        delayed++;
        const previous = records[index - 1];
        if (previous === undefined) throw new Error('no previous tick');
        expect(isAligned(previous.facing, previous.targetHeading) && previous.pitched, `tick ${tick}`).toBe(false);
      }
      lastShot = tick;
    }
    // Seed 1 has a few retargets where the turn outlasts the cooldown; without them this test checks nothing.
    expect(delayed).toBeGreaterThan(0);
  });

  function turnNeeded({ facingBefore, targetHeading }: TickRecord): number {
    if (targetHeading === null) return 0;
    return Math.abs(shortestTurn(facingBefore, targetHeading));
  }
});

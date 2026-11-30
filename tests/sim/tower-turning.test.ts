import { beforeAll, describe, expect, it } from 'vitest';
import { Projectile, Tower } from '../../src/sim/components.ts';
import { DT, TOWER_AIM_TOLERANCE, TOWER_FIRE_INTERVAL_TICKS, TOWER_TURN_RATE } from '../../src/sim/config.ts';
import { createWorld, Facing, Position, selectEvents, selectHud, setupGame, step, type Entity } from '../../src/sim/index.ts';

// Acceptance criteria from #34, seed 1 and default config, over 10 minutes of game time.
const SEED = 1;
const TEN_MINUTES = 36_000;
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
  /** Heading from the tower to its target after the step, or null with no target. */
  targetHeading: number | null;
  readyToFire: boolean;
  shots: { facing: number; targetHeading: number | null }[];
  leaked: number;
  killed: number;
};

function headingFrom(from: { x: number; y: number }, to: { x: number; y: number }): number {
  return Math.atan2(to.y - from.y, to.x - from.x);
}

function record(): TickRecord[] {
  const world = createWorld({ seed: SEED });
  setupGame(world);
  const [towerRow] = [...world.query(Tower, Position, Facing)];
  if (towerRow === undefined) throw new Error('no tower');
  const [, tower, towerPosition, towerFacing] = towerRow;
  const seenBolts = new Set<Entity>();
  const records: TickRecord[] = [];

  for (let i = 0; i < TEN_MINUTES; i++) {
    const facingBefore = towerFacing.angle;
    step(world);
    const { tick } = selectHud(world);
    const targetPosition = tower.target === null ? undefined : world.get(tower.target, Position);
    const targetHeading = targetPosition === undefined ? null : headingFrom(towerPosition, targetPosition);

    const shots: TickRecord['shots'] = [];
    for (const [bolt, projectile, facing] of world.query(Projectile, Facing)) {
      if (seenBolts.has(bolt)) continue;
      seenBolts.add(bolt);
      const boltTarget = world.get(projectile.target, Position);
      shots.push({ facing: facing.angle, targetHeading: boltTarget === undefined ? null : headingFrom(towerPosition, boltTarget) });
    }

    const events = selectEvents(world);
    records.push({
      tick,
      facingBefore,
      facing: towerFacing.angle,
      targetHeading,
      readyToFire: tower.nextFireTick <= tick,
      shots,
      leaked: events.filter((event) => event.type === 'enemyLeaked').length,
      killed: events.filter((event) => event.type === 'enemyKilled').length,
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
  });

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
    const retarget = records.reduce((best, entry) => (turnNeeded(entry.tick) > turnNeeded(best.tick) ? entry : best));
    expect(turnNeeded(retarget.tick)).toBeGreaterThan(Math.PI / 2);
    const turnTicks = Math.ceil(turnNeeded(retarget.tick) / maxStep);
    expect(turnTicks).toBeGreaterThan(5);
    // The target walks on during the turn, so leave a tick of slack at the end.
    const turning = records.filter(({ tick }) => tick >= retarget.tick && tick < retarget.tick + turnTicks - 2);
    for (const { tick, facing, targetHeading, shots } of turning) {
      expect(isAligned(facing, targetHeading), `tick ${tick}`).toBe(false);
      expect(shots, `tick ${tick}`).toEqual([]);
    }
  });

  it('never fires a bolt unless the tower faces its target, and the bolt leaves along the tower’s facing', () => {
    const shots = records.flatMap(({ tick, facing, shots }) => shots.map((shot) => ({ tick, towerFacing: facing, ...shot })));
    expect(shots.length).toBeGreaterThan(500);
    for (const { tick, towerFacing, facing, targetHeading } of shots) {
      expect(facing, `tick ${tick}`).toBe(towerFacing);
      expect(isAligned(towerFacing, targetHeading), `tick ${tick}`).toBe(true);
    }
  });

  it('fires on the first aligned tick when its cooldown ran out while it was still turning', () => {
    let lastShot = -Infinity;
    let delayed = 0;
    for (const [index, { tick, facing, targetHeading, readyToFire, shots }] of records.entries()) {
      // Aligned with the cooldown over after a step means TowerFire skipped a shot it owed.
      expect(readyToFire && isAligned(facing, targetHeading), `tick ${tick}`).toBe(false);
      if (shots.length === 0) continue;
      if (tick - lastShot > TOWER_FIRE_INTERVAL_TICKS && Number.isFinite(lastShot)) {
        delayed++;
        const previous = records[index - 1];
        if (previous === undefined) throw new Error('no previous tick');
        expect(isAligned(previous.facing, previous.targetHeading), `tick ${tick}`).toBe(false);
      }
      lastShot = tick;
    }
    // Seed 1 has a few retargets where the turn outlasts the cooldown; without them this test checks nothing.
    expect(delayed).toBeGreaterThan(0);
  });

  it('keeps balance: 15–25% of resolved grunts leak, and the first leak comes after tick 6,000', () => {
    const kills = records.reduce((sum, { killed }) => sum + killed, 0);
    const leaks = records.reduce((sum, { leaked }) => sum + leaked, 0);
    const firstLeak = records.find(({ leaked }) => leaked > 0);
    const leakShare = leaks / (kills + leaks);
    expect(leakShare).toBeGreaterThanOrEqual(0.15);
    expect(leakShare).toBeLessThanOrEqual(0.25);
    expect(firstLeak?.tick).toBeGreaterThan(6_000);
  });

  function turnNeeded(tick: number): number {
    const entry = records.find((candidate) => candidate.tick === tick);
    if (entry === undefined || entry.targetHeading === null) return 0;
    return Math.abs(shortestTurn(entry.facingBefore, entry.targetHeading));
  }
});

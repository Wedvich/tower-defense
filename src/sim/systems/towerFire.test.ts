import { describe, expect, it } from 'vitest';
import { Facing, Health, Pitch, Position, PreviousFacing, PreviousPosition, Projectile, Renderable, Tower } from '../components.ts';
import { PROJECTILE_SPEED, TICK_RATE, TOWER_AIM_TOLERANCE, TOWER_FIRE_INTERVAL_TICKS, TOWER_PITCH_TOLERANCE } from '../config.ts';
import type { Entity, World } from '../ecs/world.ts';
import { selectClock, selectEvents } from '../selectors.ts';
import { setupGame } from '../setup.ts';
import { angleDelta, headingTo } from '../utils/angle.ts';
import { launchPitch } from '../utils/launch.ts';
import { addTowerComponents } from '../utils/tower.ts';
import { createWorld, step } from '../world.ts';
import { addEnemy, addTower, field, fieldWorld, projectiles } from './testing.ts';
import { LONG_TEST_TIMEOUT_MS } from '../../../tests/support/timeouts.ts';

/** On the start lane's top leg, 5 tiles along it: the old field's (5, 2.5). */
const TOP = field(5, 2.5);
/** Two tiles south of `TOP`, inside the U. */
const SOUTH = field(5, 4.5);

describe('TowerFire', () => {
  it('fires as soon as it has a target, then once every fireIntervalTicks', () => {
    const world = fieldWorld();
    addTower(world, TOP.x, TOP.y, { range: 2, fireIntervalTicks: 30 });
    const enemy = addEnemy(world, 4, 0);
    world.add(enemy, Health, { current: 1000, max: 1000 });

    const seen = new Set<number>();
    const fireTicks: number[] = [];
    for (let i = 0; i < 70; i++) {
      step(world);
      for (const projectile of projectiles(world)) {
        if (seen.has(projectile)) continue;
        seen.add(projectile);
        fireTicks.push(selectClock(world).tick);
      }
    }
    expect(fireTicks).toEqual([1, 31, 61]);
  });

  it('holds fire without a target, and fires on the tick one comes into range', () => {
    const world = fieldWorld();
    addTower(world, TOP.x, TOP.y, { range: 2 });
    for (let i = 0; i < 10; i++) step(world);
    expect(projectiles(world)).toEqual([]);

    addEnemy(world, 4, 0);
    step(world);
    expect(projectiles(world)).toHaveLength(1);
  });

  it('spawns a projectile.bolt at the tower, facing the target, carrying its damage and source', () => {
    const world = fieldWorld();
    const tower = addTower(world, SOUTH.x, SOUTH.y, { range: 3, damage: 7 });
    const enemy = addEnemy(world, 5, 0);
    step(world);

    const [projectile] = projectiles(world);
    if (projectile === undefined) throw new Error('no projectile');
    expect(world.get(projectile, Position)).toEqual(SOUTH);
    expect(world.get(projectile, PreviousPosition)).toEqual(SOUTH);
    expect(world.get(projectile, Renderable)).toEqual({ assetId: 'projectile.bolt' });
    // The enemy is due north (-y) of the tower.
    expect(world.get(projectile, Facing)?.angle).toBeCloseTo(-Math.PI / 2, 12);
    expect(world.get(projectile, Projectile)).toEqual({
      source: tower,
      target: enemy,
      damage: 7,
      onHit: null,
      tilesPerSecond: PROJECTILE_SPEED,
      landX: TOP.x,
      landY: TOP.y,
      launchAngle: -Math.PI / 2,
      launchPitch: launchPitch(SOUTH, TOP),
      launchX: SOUTH.x,
      launchY: SOUTH.y,
      launchTick: 1,
    });
  });
});

describe('TowerFire projectile model', () => {
  it("draws the projectile as the tower's projectileAssetId", () => {
    const world = fieldWorld();
    addTower(world, SOUTH.x, SOUTH.y, { range: 3, projectileAssetId: 'projectile.acid' });
    addEnemy(world, 5, 0);
    step(world);
    const [projectile] = projectiles(world);
    if (projectile === undefined) throw new Error('no projectile');
    expect(world.get(projectile, Renderable)).toEqual({ assetId: 'projectile.acid' });
  });
});

describe('TowerFire towerFired', () => {
  it('emits one towerFired per projectile, on its fire tick, with the tower, its position and the launch yaw and pitch', () => {
    const world = fieldWorld();
    setupGame(world);
    const seen = new Set<Entity>();
    let fired = 0;
    for (let i = 0; i < 6000; i++) {
      step(world);
      const { tick } = selectClock(world);
      const events = selectEvents(world).filter((event) => event.type === 'towerFired');
      const spawned = projectiles(world).filter((projectile) => !seen.has(projectile));
      expect(events).toHaveLength(spawned.length);
      for (const [index, projectile] of spawned.entries()) {
        seen.add(projectile);
        const shot = world.get(projectile, Projectile);
        if (shot === undefined) throw new Error('not a projectile');
        const position = world.get(shot.source, Position);
        expect(events[index]).toEqual({
          type: 'towerFired',
          entity: shot.source,
          x: position?.x,
          y: position?.y,
          angle: shot.launchAngle,
          pitch: shot.launchPitch,
          tick,
        });
        expect(shot.launchTick).toBe(tick);
        fired++;
      }
    }
    expect(fired).toBeGreaterThan(20);
  }, LONG_TEST_TIMEOUT_MS);

  it('emits nothing while a tower holds fire', () => {
    const world = fieldWorld();
    addTower(world, TOP.x, TOP.y, { range: 2 });
    for (let i = 0; i < 10; i++) {
      step(world);
      expect(selectEvents(world).filter((event) => event.type === 'towerFired')).toEqual([]);
    }
  });
});

describe('TowerFire alignment', () => {
  const DEG = Math.PI / 180;

  /** Tower at (5, 2.5) facing east, turning 30° a tick, with a tough enemy due west (180°): a 6-tick turn. */
  function misaligned(nextFireTick: number): { world: World; tower: Entity } {
    const world = fieldWorld();
    const tower = addTower(world, TOP.x, TOP.y, { range: 2, nextFireTick, turnRadiansPerSecond: 30 * DEG * TICK_RATE });
    const enemy = addEnemy(world, 4, 0);
    world.add(enemy, Health, { current: 1000, max: 1000 });
    return { world, tower };
  }

  /** The tick of each new projectile over `ticks` steps. */
  function fireTicks(world: World, ticks: number): number[] {
    const seen = new Set<number>();
    const result: number[] = [];
    for (let i = 0; i < ticks; i++) {
      step(world);
      for (const projectile of projectiles(world)) {
        if (seen.has(projectile)) continue;
        seen.add(projectile);
        result.push(selectClock(world).tick);
      }
    }
    return result;
  }

  it('holds fire while turning, even with the cooldown over, and fires on the first aligned tick', () => {
    const { world, tower } = misaligned(0);
    expect(fireTicks(world, 5)).toEqual([]);
    expect(Math.abs(world.get(tower, Facing)?.angle ?? 0)).toBeLessThan(180 * DEG - TOWER_AIM_TOLERANCE);
    // Aligned on tick 6; the cooldown restarts from there.
    expect(fireTicks(world, 40)).toEqual([6, 36]);
  });

  it('waits out the cooldown when it aligns before the cooldown is over', () => {
    const { world } = misaligned(20);
    expect(fireTicks(world, 30)).toEqual([20]);
  });

  it('fires within the aim tolerance, but not just outside it', () => {
    for (const [offset, fires] of [
      [TOWER_AIM_TOLERANCE * 0.99, true],
      [TOWER_AIM_TOLERANCE * 1.01, false],
    ] as const) {
      const world = fieldWorld();
      // Turning is too slow to close the gap within the one tick under test.
      const tower = addTower(world, TOP.x, TOP.y, { range: 2, turnRadiansPerSecond: 0 });
      addEnemy(world, 4, 0);
      world.add(tower, Facing, { angle: Math.PI - offset });
      step(world);
      expect(projectiles(world).length > 0).toBe(fires);
    }
  });

  it('launches the projectile facing its landing point, and records the tower facing and tick for the renderer', () => {
    const world = fieldWorld();
    const tower = addTower(world, TOP.x, TOP.y, { range: 2, turnRadiansPerSecond: 0 });
    addEnemy(world, 4, 0);
    const facing = Math.PI - TOWER_AIM_TOLERANCE / 2;
    world.add(tower, Facing, { angle: facing });
    step(world);
    const [projectile] = projectiles(world);
    if (projectile === undefined) throw new Error('no projectile');
    // The enemy stands due west, so it lands there; the tower was a little off that line.
    expect(world.get(projectile, Projectile)).toMatchObject({ landX: expect.closeTo(TOP.x - 1, 12), landY: TOP.y, launchAngle: facing, launchTick: 1 });
    expect(world.get(projectile, Facing)?.angle).toBeCloseTo(Math.PI, 12);
    expect(world.get(projectile, PreviousFacing)).toEqual(world.get(projectile, Facing));
  });
});

describe('TowerFire pitch gate (#166)', () => {
  const DEG = Math.PI / 180;
  const TOWER_AT = TOP;

  /** Tower at (5, 2.5) already facing a tough enemy due west, its level barrel tilting `pitchRate` a tick. */
  function facingTarget(pitchRate: number, pitch = 0): { world: World; tower: Entity; desired: number } {
    const world = fieldWorld();
    const tower = addTower(world, TOWER_AT.x, TOWER_AT.y, { range: 3 }, { angle: pitch, radiansPerSecond: pitchRate * TICK_RATE });
    world.add(tower, Facing, { angle: Math.PI });
    const enemy = addEnemy(world, 2.5, 0);
    world.add(enemy, Health, { current: 1000, max: 1000 });
    return { world, tower, desired: launchPitch(TOWER_AT, field(2.5, 2.5)) };
  }

  /** The tick of each new projectile over `ticks` steps. */
  function fireTicks(world: World, ticks: number): number[] {
    const seen = new Set<number>();
    const result: number[] = [];
    for (let i = 0; i < ticks; i++) {
      step(world);
      for (const projectile of projectiles(world)) {
        if (seen.has(projectile)) continue;
        seen.add(projectile);
        result.push(selectClock(world).tick);
      }
    }
    return result;
  }

  it('holds fire while the barrel tilts, though the head faces the aim, and fires on the first tick it is on target', () => {
    const { world, desired } = facingTarget(2 * DEG);
    expect(desired).toBeGreaterThan(9 * DEG);
    // The barrel rises 2° a tick from level and must come within 1°.
    const onTarget = Math.ceil((desired - TOWER_PITCH_TOLERANCE) / (2 * DEG));
    expect(fireTicks(world, onTarget + 1)).toEqual([onTarget]);
  });

  it('fires within the pitch tolerance, but not just outside it, and records the barrel pitch on the projectile', () => {
    for (const [offset, fires] of [
      [TOWER_PITCH_TOLERANCE * 0.99, true],
      [-TOWER_PITCH_TOLERANCE * 0.99, true],
      [TOWER_PITCH_TOLERANCE * 1.01, false],
      [-TOWER_PITCH_TOLERANCE * 1.01, false],
    ] as const) {
      // A barrel that can't tilt stays exactly `offset` off the launch pitch.
      const { world, tower, desired } = facingTarget(0);
      world.add(tower, Pitch, { angle: desired + offset, radiansPerSecond: 0 });
      step(world);
      const [projectile] = projectiles(world);
      expect(projectile !== undefined).toBe(fires);
      if (projectile === undefined) continue;
      expect(world.get(projectile, Projectile)?.launchPitch).toBe(desired + offset);
    }
  });

  it('gates a tower without Pitch on its heading alone, recording the launch pitch for its aim', () => {
    const { world, tower, desired } = facingTarget(0);
    world.remove(tower, Pitch);
    step(world);
    const [projectile] = projectiles(world);
    if (projectile === undefined) throw new Error('no projectile');
    expect(world.get(projectile, Projectile)?.launchPitch).toBe(desired);
  });

  it('never fires off its launch pitch or heading, on seed 1 over 4 minutes with a second tower that idles between enemies', { timeout: LONG_TEST_TIMEOUT_MS }, () => {
    const world = createWorld({ seed: 1 });
    setupGame(world);
    const [[first] = []] = world.query(Tower);
    if (first === undefined) throw new Error('setupGame placed no tower');
    // The start region's (1, 12), beside the starting tower in the west lane's kink: it idles between enemies, the case #166 fixed (its
    // log found every shot after an idle gap leaving up to 15.6° low).
    const second = world.create();
    addTowerComponents((def, data) => world.add(second, def, data), field(-1, 10));
    const shots = new Map<Entity, number>();
    const lastShot = new Map<Entity, number>();
    let secondAfterIdle = 0;
    // 4 minutes, not 10, so the test stays quick (#360); seed 1's second tower comes back from idle at least 5 times in them.
    for (let i = 0; i < 4 * 60 * TICK_RATE; i++) {
      step(world);
      const { tick } = selectClock(world);
      for (const [, projectile] of world.query(Projectile)) {
        if (projectile.launchTick !== tick) continue;
        const position = world.get(projectile.source, Position);
        const pitch = world.get(projectile.source, Pitch);
        const facing = world.get(projectile.source, Facing);
        if (position === undefined || pitch === undefined || facing === undefined) throw new Error('no source');
        const aim = { x: projectile.landX, y: projectile.landY };
        expect(Math.abs(pitch.angle - launchPitch(position, aim))).toBeLessThanOrEqual(TOWER_PITCH_TOLERANCE);
        expect(Math.abs(angleDelta(facing.angle, headingTo(position, aim)))).toBeLessThanOrEqual(TOWER_AIM_TOLERANCE);
        expect(projectile.launchPitch).toBe(pitch.angle);
        shots.set(projectile.source, (shots.get(projectile.source) ?? 0) + 1);
        const previous = lastShot.get(projectile.source);
        if (projectile.source === second && previous !== undefined && tick - previous > 2 * TOWER_FIRE_INTERVAL_TICKS) secondAfterIdle++;
        lastShot.set(projectile.source, tick);
      }
    }
    expect(shots.get(first)).toBeGreaterThan(50);
    expect(shots.get(second)).toBeGreaterThan(50);
    // The case this test exists for; fails if a wave change moves the idle gaps past 4 minutes.
    expect(secondAfterIdle).toBeGreaterThanOrEqual(5);
  });
});

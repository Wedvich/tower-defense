import { describe, expect, it } from 'vitest';
import { Armour, Facing, Health, PathProgress, Pitch, Position, StatusEffects, Tower } from '../components.ts';
import { TICK_RATE } from '../config.ts';
import type { Entity, World } from '../ecs/world.ts';
import { selectHud } from '../selectors.ts';
import { setupGame } from '../setup.ts';
import { GameMap, Regions, Spawner, Time } from '../singletons.ts';
import { laneOpenWave } from '../utils/lane.ts';
import { launchPitch } from '../utils/launch.ts';
import { samplePath } from '../utils/path.ts';
import { applyStatus } from '../utils/status.ts';
import { createWorld, step } from '../world.ts';
import { addEnemy, addTower, FIELD, fieldWorld, projectiles, START_LANE } from './testing.ts';

// Tower on the top leg of the U (the old field's y = 2.5) with range 2: an enemy `d` tiles along the lane stands at
// FIELD + (d, 2.5), so the tower stands over distance TOWER_D.
const TOWER_D = 5;
const TOWER_X = FIELD.x + TOWER_D;
const TOWER_Y = FIELD.y + 2.5;
/** The old field's row 4.5: two tiles south of the top leg. */
const SOUTH_Y = FIELD.y + 4.5;

function setup(): { world: World; tower: Entity } {
  const world = fieldWorld();
  // Huge cooldown: these tests are about aiming, not firing.
  const tower = addTower(world, TOWER_X, TOWER_Y, { range: 2, nextFireTick: Number.MAX_SAFE_INTEGER });
  return { world, tower };
}

function targetOf(world: World, tower: Entity): Entity | null | undefined {
  return world.get(tower, Tower)?.target;
}

describe('Targeting', () => {
  it('picks the enemy in range furthest along the path, ignoring one further on but out of range', () => {
    const { world, tower } = setup();
    addEnemy(world, 4, 0);
    const furthestInRange = addEnemy(world, 6, 0);
    addEnemy(world, 7.5, 0);
    step(world);
    expect(targetOf(world, tower)).toBe(furthestInRange);
  });

  it('breaks ties on path distance by lowest entity id', () => {
    const { world, tower } = setup();
    const first = addEnemy(world, 5, 0);
    addEnemy(world, 5, 0);
    step(world);
    expect(targetOf(world, tower)).toBe(first);
  });

  it('counts an enemy exactly at the range as in range, and one just past it as out', () => {
    const edge = setup();
    const atEdge = addEnemy(edge.world, TOWER_D - 2, 0);
    step(edge.world);
    expect(targetOf(edge.world, edge.tower)).toBe(atEdge);

    const past = setup();
    addEnemy(past.world, TOWER_D - 2.01, 0);
    step(past.world);
    expect(targetOf(past.world, past.tower)).toBeNull();
  });

  it('keeps its target while it is alive and in range, then switches to the best remaining one', () => {
    const { world, tower } = setup();
    const first = addEnemy(world, 4, 0);
    step(world);
    expect(targetOf(world, tower)).toBe(first);

    const further = addEnemy(world, 6, 0);
    const behind = addEnemy(world, 4.5, 0);
    step(world);
    expect(targetOf(world, tower)).toBe(first);

    const progress = world.get(first, PathProgress);
    if (progress === undefined) throw new Error('no progress');
    progress.distance = 2.5;
    step(world);
    expect(targetOf(world, tower)).toBe(further);

    const health = world.get(further, Health);
    if (health === undefined) throw new Error('no health');
    health.current = 0;
    step(world);
    expect(targetOf(world, tower)).toBe(behind);
  });

  it('drops a target that is gone and has nothing to aim at with no enemy in range', () => {
    const { world, tower } = setup();
    const enemy = addEnemy(world, 4, 0);
    step(world);
    world.destroy(enemy);
    step(world);
    expect(targetOf(world, tower)).toBeNull();
  });

  it('faces a standing target, aiming at where it stands', () => {
    const { world, tower } = setup();
    addEnemy(world, 4, 0);
    step(world);
    expect(world.get(tower, Tower)?.aim).toEqual({ x: expect.closeTo(FIELD.x + 4, 12), y: TOWER_Y });
    expect(world.get(tower, Facing)?.angle).toBeCloseTo(Math.PI, 12);
  });

  it('faces the lead point of a moving target, not where it is now, and clears its aim with no target', () => {
    const world = fieldWorld();
    // Two tiles south of the top leg; the enemy walks east across in front of the tower.
    const tower = addTower(world, TOWER_X, SOUTH_Y, { range: 3, nextFireTick: Number.MAX_SAFE_INTEGER });
    const enemy = addEnemy(world, 4.9, 1.5);
    step(world);
    const position = world.get(enemy, Position);
    const aim = world.get(tower, Tower)?.aim;
    if (position === undefined || aim === undefined || aim === null) throw new Error('no aim');
    expect(aim.y).toBe(TOWER_Y);
    expect(aim.x).toBeGreaterThan(position.x + 0.3);
    expect(world.get(tower, Facing)?.angle).toBeCloseTo(Math.atan2(aim.y - SOUTH_Y, aim.x - TOWER_X), 12);

    world.destroy(enemy);
    step(world);
    expect(world.get(tower, Tower)?.aim).toBeNull();
  });
});

describe('Targeting uncorroded armour first (#647)', () => {
  function acidSetup(): { world: World; tower: Entity } {
    const world = fieldWorld();
    const tower = addTower(world, TOWER_X, TOWER_Y, {
      range: 2,
      targeting: 'uncorrodedArmourFirst',
      nextFireTick: Number.MAX_SAFE_INTEGER,
    });
    return { world, tower };
  }

  /** A standing enemy `distance` along the lane with `armour` armour: a brute as far as targeting can tell. */
  function brute(world: World, distance: number, armour = 10): Entity {
    const enemy = addEnemy(world, distance, 0);
    world.add(enemy, Armour, { current: armour, max: 10 });
    return enemy;
  }

  function corrode(world: World, enemy: Entity): void {
    const effects = world.get(enemy, StatusEffects);
    if (effects === undefined) throw new Error('no status effects');
    applyStatus(effects.corroded, world.singleton(Time).tick + 240, 16);
  }

  it('skips a corroded brute and a grunt further along for the uncorroded brute behind them', () => {
    const { world, tower } = acidSetup();
    const corroded = brute(world, 6.5);
    corrode(world, corroded);
    addEnemy(world, 6, 0);
    const fresh = brute(world, 3.5);
    step(world);
    expect(targetOf(world, tower)).toBe(fresh);
  });

  it('takes the uncorroded brute furthest along, ties to the lowest id, and counts one with no armour left as unarmoured', () => {
    const { world, tower } = acidSetup();
    brute(world, 6.5, 0);
    brute(world, 4);
    const first = brute(world, 5);
    brute(world, 5);
    step(world);
    expect(targetOf(world, tower)).toBe(first);
  });

  it('falls back to the enemy furthest along with no uncorroded armour in range, as a basic tower does', () => {
    const { world, tower } = acidSetup();
    const corroded = brute(world, 4);
    corrode(world, corroded);
    const grunt = addEnemy(world, 6, 0);
    // In armour, but out of range.
    brute(world, 7.5);
    step(world);
    expect(targetOf(world, tower)).toBe(grunt);
  });

  it('keeps a grunt it holds while no uncorroded armour is in range, and switches the tick a fresh brute is in range', () => {
    const { world, tower } = acidSetup();
    const grunt = addEnemy(world, 4, 0);
    step(world);
    expect(targetOf(world, tower)).toBe(grunt);

    addEnemy(world, 6, 0);
    const corroded = brute(world, 6.5);
    corrode(world, corroded);
    step(world);
    expect(targetOf(world, tower)).toBe(grunt);

    const fresh = brute(world, 3.5);
    step(world);
    expect(targetOf(world, tower)).toBe(fresh);
  });

  it('keeps the uncorroded brute it holds, then moves on to the next once that one is corroded', () => {
    const { world, tower } = acidSetup();
    const held = brute(world, 4);
    step(world);
    expect(targetOf(world, tower)).toBe(held);

    const next = brute(world, 3.5);
    const further = brute(world, 6);
    step(world);
    expect(targetOf(world, tower)).toBe(held);

    corrode(world, held);
    step(world);
    expect(targetOf(world, tower)).toBe(further);
    corrode(world, further);
    step(world);
    expect(targetOf(world, tower)).toBe(next);
  });

  it('goes back to a brute once its corrosion runs out', () => {
    const { world, tower } = acidSetup();
    const corroded = brute(world, 4);
    const effects = world.get(corroded, StatusEffects);
    if (effects === undefined) throw new Error('no status effects');
    applyStatus(effects.corroded, world.singleton(Time).tick + 3, 16);
    const grunt = addEnemy(world, 6, 0);
    step(world);
    expect(targetOf(world, tower)).toBe(grunt);
    step(world);
    step(world);
    expect(targetOf(world, tower)).toBe(corroded);
  });
});

describe('Targeting turn rate', () => {
  const DEG = Math.PI / 180;
  const STEP = 30 * DEG;

  /** A tower at (x, y) turning STEP per tick, starting at `startAngle`. */
  function turning(x: number, y: number, startAngle: number): { world: World; tower: Entity } {
    const world = fieldWorld();
    const tower = addTower(world, x, y, {
      range: 2,
      nextFireTick: Number.MAX_SAFE_INTEGER,
      turnRadiansPerSecond: STEP * TICK_RATE,
    });
    const facing = world.get(tower, Facing);
    if (facing === undefined) throw new Error('no facing');
    facing.angle = startAngle;
    return { world, tower };
  }

  function anglesOver(world: World, tower: Entity, ticks: number): number[] {
    const angles: number[] = [];
    for (let i = 0; i < ticks; i++) {
      step(world);
      const angle = world.get(tower, Facing)?.angle;
      if (angle === undefined) throw new Error('no facing');
      angles.push(angle / DEG);
    }
    return angles;
  }

  it('turns by at most its rate per tick, then lands on and holds the target heading', () => {
    const { world, tower } = turning(TOWER_X, TOWER_Y, 0);
    addEnemy(world, 4, 0); // due west: 180°
    const angles = anglesOver(world, tower, 7).map((a) => Math.abs(a));
    expect(angles).toEqual([30, 60, 90, 120, 150, 180, 180].map((a) => expect.closeTo(a, 9)));
  });

  it('takes the short way round across ±180°', () => {
    // Tower two tiles south of an enemy on the top leg: the target is due north, -90°. From 150° the
    // short way is +120° through 180°, not -240° through 0°.
    const { world, tower } = turning(TOWER_X, SOUTH_Y, 150 * DEG);
    addEnemy(world, 5, 0);
    const angles = anglesOver(world, tower, 5).map((a) => ((a % 360) + 360) % 360);
    expect(angles).toEqual([180, 210, 240, 270, 270].map((a) => expect.closeTo(a, 9)));
  });

  it('holds its heading without a target', () => {
    const { world, tower } = turning(TOWER_X, TOWER_Y, 42 * DEG);
    expect(anglesOver(world, tower, 3)).toEqual([42, 42, 42].map((a) => expect.closeTo(a, 9)));
  });
});

describe('Targeting pitch (#166)', () => {
  const DEG = Math.PI / 180;

  /** A tower at the old field's (5, 2.5) tilting 3° a tick from `startPitch`, with a still enemy 3 tiles due west. */
  function tilting(startPitch: number): { world: World; tower: Entity; enemy: Entity; desired: number } {
    const world = fieldWorld();
    const tower = addTower(
      world,
      TOWER_X,
      TOWER_Y,
      { range: 3.5, nextFireTick: Number.MAX_SAFE_INTEGER },
      { angle: startPitch, radiansPerSecond: 3 * DEG * TICK_RATE },
    );
    const enemy = addEnemy(world, 2, 0);
    return { world, tower, enemy, desired: launchPitch({ x: TOWER_X, y: TOWER_Y }, { x: FIELD.x + 2, y: TOWER_Y }) };
  }

  function pitchesOver(world: World, tower: Entity, ticks: number): number[] {
    const pitches: number[] = [];
    for (let i = 0; i < ticks; i++) {
      step(world);
      const pitch = world.get(tower, Pitch)?.angle;
      if (pitch === undefined) throw new Error('no pitch');
      pitches.push(pitch);
    }
    return pitches;
  }

  it('tilts towards the launch pitch for its aim by at most its rate per tick, from above or below, then lands on it', () => {
    for (const start of [0, 30 * DEG]) {
      const { world, tower, desired } = tilting(start);
      const ticks = Math.ceil(Math.abs(desired - start) / (3 * DEG));
      const pitches = pitchesOver(world, tower, ticks + 2);
      const expected = pitches.map((_, i) => (i + 1 >= ticks ? desired : start + Math.sign(desired - start) * 3 * DEG * (i + 1)));
      // Seeded from the barrel's pitch, the target can differ from a cold `launchPitch` in the last digits.
      expect(pitches).toEqual(expected.map((p) => expect.closeTo(p, 8)));
    }
  });

  it('holds its tilt once its target is gone, like its heading', () => {
    const { world, tower, enemy, desired } = tilting(0);
    pitchesOver(world, tower, 10);
    world.destroy(enemy);
    const held = world.get(tower, Pitch)?.angle;
    expect(held).toBeCloseTo(desired, 8);
    expect(pitchesOver(world, tower, 5)).toEqual([held, held, held, held, held]);
    expect(world.get(tower, Tower)?.aim).toBeNull();
  });
});

describe('Targeting and the fog (#455)', () => {
  it('neither targets nor fires at an enemy across a locked border, however close, until it crosses', () => {
    const world = createWorld({ seed: 1 });
    const map = world.singleton(GameMap);
    const startX = map.regions[map.start]?.x ?? 0;
    // The start lane walks east out of the locked west region into the start region.
    let border = 0;
    while (samplePath(START_LANE, border).x < startX) border += 0.01;
    const crossing = samplePath(START_LANE, border);
    // Inside the start region, 1.5 tiles from the border; range 4 reaches 2.5 tiles into the fog.
    const tower = addTower(world, startX + 1.5, crossing.y - 1.5, { range: 4 });
    const enemy = addEnemy(world, border - 2, 1.5);

    const enemyX = (): number => world.get(enemy, Position)?.x ?? Infinity;
    let ticks = 0;
    for (step(world); enemyX() < startX; step(world)) {
      ticks++;
      expect(world.get(tower, Tower)?.target, `tick ${ticks}`).toBeNull();
      expect(projectiles(world), `tick ${ticks}`).toEqual([]);
    }
    // Two tiles at 1.5 tiles a second: it was in range and in the fog for the whole walk.
    expect(ticks).toBeGreaterThan(70);

    step(world);
    expect(world.get(tower, Tower)?.target).toBe(enemy);
    expect(projectiles(world)).toHaveLength(1);
  });
});

describe('Targeting on a busy big map (#533)', () => {
  /** Tower ranges cycled over the towers: under a grid cell, about one, and spanning several. */
  const RANGES = [2, 4.5, 4, 7.25, 12] as const;
  const TICKS = 3_000;

  /**
   * Seed 3's `setupGame` with every lane live, two regions left in the fog, and a tower every 5 tiles across the whole
   * map, every third one on whole-tile coordinates (cell borders), and 100 extra grunts strung along each lane at
   * mixed speeds. The towers fire, so enemies die as well as leak.
   */
  function busyGame(): World {
    const world = createWorld({ seed: 3 });
    setupGame(world);
    const unlocked = world.singleton(Regions).unlocked;
    unlocked.fill(true);
    unlocked[2] = false;
    unlocked[6] = false;
    world.singleton(Spawner).wave = laneOpenWave(world.singleton(GameMap).lanes.length - 1);
    const { width, height, lanes } = world.singleton(GameMap);
    for (const [lane, { geometry }] of lanes.entries()) {
      for (let k = 0; k < 100; k++) addEnemy(world, (k * geometry.length) / 100, 1 + (k % 5) * 0.4, 1, lane);
    }
    let n = 0;
    for (let y = 2; y < height; y += 5) {
      for (let x = 2; x < width; x += 5) {
        const offset = n % 3 === 0 ? 0 : 0.5;
        addTower(world, x + offset, y + offset, { range: RANGES[n % RANGES.length] ?? 2, fireIntervalTicks: 20 });
        n++;
      }
    }
    return world;
  }

  it('picks the same target for every tower on every tick as the full scan did before the grid', () => {
    const world = busyGame();
    const towers = [...world.query(Tower)].map(([entity]) => entity);
    let hash = 0x811c9dc5;
    let targeted = 0;
    const seen = new Set<Entity>();
    for (let tick = 0; tick < TICKS; tick++) {
      step(world);
      for (const tower of towers) {
        const target = world.get(tower, Tower)?.target ?? null;
        if (target !== null) {
          targeted++;
          seen.add(target);
        }
        hash = Math.imul(hash ^ (target ?? 0), 0x01000193) >>> 0;
      }
    }
    const hud = selectHud(world);
    // Recorded on main before the grid (22b294c), when every tower scanned every enemy, as hash 1441332644 over 40698
    // targets. Re-pinned for #568: wave 16's field no longer clears in these ticks, so wave 17 never spawns. Re-pinned for
    // #571: setup's 8 new deposits shift every enemy's entity id, which the hash folds in; the counts didn't move.
    expect({ hash, targeted, targets: seen.size, kills: hud.kills, leaks: hud.leaks }).toEqual({
      hash: 4214651472,
      targeted: 40403,
      targets: 411,
      kills: 301,
      leaks: 126,
    });
  });
});

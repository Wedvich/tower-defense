import { Group, Material, Mesh, type Object3D, Quaternion, Vector3 } from 'three';
import { describe, expect, it, vi } from 'vitest';
import {
  BARREL_LENGTH,
  BARREL_PIVOT_OFFSET,
  Facing,
  HIT_HEIGHT,
  Health,
  Landing,
  MUZZLE_HEIGHT,
  PathProgress,
  Pitch,
  Position,
  PreviousFacing,
  PreviousPitch,
  PreviousPosition,
  Projectile,
  DT,
  Renderable,
  Speed,
  TICK_RATE,
  TOWER_AIM_TOLERANCE,
  TOWER_DROP_HEIGHT,
  TOWER_PITCH_RATE,
  TOWER_PITCH_TOLERANCE,
  TOWER_TURN_RATE,
  Tower,
  createWorld,
  enqueueCommand,
  selectClock,
  selectEvents,
  selectMap,
  setupGame,
  step,
  type Entity,
  type GameEvent,
  type Point,
  type World,
} from '../sim/index.ts';
import { boltPose, launchPitch, muzzleTip } from './arc.ts';
import { createIsoCamera } from './camera.ts';
import { toScene, toSceneYaw } from './coords.ts';
import { BRUTE_STRIDE, createBrute, setBruteWalkPhase } from './models/brute.ts';
import { GRUNT_STRIDE, createGrunt, setWalkPhase } from './models/grunt.ts';
import { HEALTH_BAR_WIDTH } from './models/healthbar.ts';
import { RECOIL_DISTANCE, RECOIL_TICKS, recoilOffset } from './recoil.ts';
import { FADE_COLOR_NAME } from './models/fade.ts';
import {
  EntitySync,
  SPAWN_FADE_TILES,
  drawnDistance,
  dropHeight,
  landingProgress,
  spawnFade,
} from './sync.ts';
import { LONG_TEST_TIMEOUT_MS } from '../../tests/support/timeouts.ts';

/** An angle in radians wrapped to (-π, π]. */
function wrapped(angle: number): number {
  return Math.atan2(Math.sin(angle), Math.cos(angle));
}

function objectOf(sync: EntitySync, entity: Entity): Object3D {
  const object = sync.objectFor(entity);
  if (object === undefined) throw new Error('no object for entity');
  return object;
}

describe('EntitySync barrel and bolts', () => {
  const DEG = Math.PI / 180;

  function game(): { world: World; tower: Entity; scene: Group; sync: EntitySync } {
    const world = createWorld({ seed: 1 });
    setupGame(world);
    const [tower] = [...world.query(Tower)].map(([entity]) => entity);
    if (tower === undefined) throw new Error('no tower');
    const scene = new Group();
    return { world, tower, scene, sync: new EntitySync(scene) };
  }

  function barrelOf(sync: EntitySync, tower: Entity): Object3D {
    const barrel = objectOf(sync, tower).getObjectByName('barrel');
    if (barrel === undefined) throw new Error('no barrel');
    return barrel;
  }

  function bolts(world: World): Entity[] {
    return [...world.query(Projectile)].map(([entity]) => entity);
  }

  /** Where a bolt lands. */
  function landingOf(world: World, bolt: Entity): Point {
    const projectile = world.get(bolt, Projectile);
    if (projectile === undefined) throw new Error('not a projectile');
    return { x: projectile.landX, y: projectile.landY };
  }

  it("draws the sim's barrel pitch, interpolated, which settles at the launch angle for the tower's aim", () => {
    const { world, tower, sync } = game();
    sync.update(world, 0);
    expect(barrelOf(sync, tower).rotation.z).toBe(0);

    // Run until the tower has held one target for a while, so the barrel has settled.
    let held = 0;
    let last: Entity | null = null;
    while (held < 30) {
      step(world);
      sync.update(world, 0.25);
      const pitch = world.get(tower, Pitch)?.angle ?? Number.NaN;
      const previous = world.get(tower, PreviousPitch)?.angle ?? Number.NaN;
      expect(barrelOf(sync, tower).rotation.z).toBeCloseTo(previous + (pitch - previous) * 0.25, 12);
      const target = world.get(tower, Tower)?.target ?? null;
      held = target !== null && target === last ? held + 1 : 0;
      last = target;
    }
    const position = world.get(tower, Position);
    const aim = world.get(tower, Tower)?.aim;
    if (position === undefined || aim === undefined || aim === null) throw new Error('no target');
    expect(Math.abs(barrelOf(sync, tower).rotation.z - launchPitch(position, aim))).toBeLessThan(TOWER_PITCH_TOLERANCE);
    expect(barrelOf(sync, tower).rotation.z).toBeGreaterThan(10 * DEG);
  });

  it("on a bolt's fire tick, draws the barrel at the bolt's launch yaw and pitch, at ×1, ×2 and ×4 (#166)", () => {
    for (const speed of [1, 2, 4]) {
      const { world, tower, scene, sync } = game();
      const position = world.get(tower, Position);
      if (position === undefined) throw new Error('no tower position');
      const seen = new Set<Entity>();
      const tip = new Vector3();
      const expected = new Vector3();
      let onFrame = 0;
      let late = 0;
      for (let frame = 0; frame < 7200 / speed; frame++) {
        // The sim's head and barrel on each tick a bolt left: what render draws at the end of that tick (alpha 1).
        const fired = new Map<Entity, { yaw: number; pitch: number }>();
        for (let i = 0; i < speed; i++) {
          step(world);
          for (const bolt of bolts(world)) {
            if (seen.has(bolt) || fired.has(bolt)) continue;
            fired.set(bolt, { yaw: world.get(tower, Facing)?.angle ?? Number.NaN, pitch: world.get(tower, Pitch)?.angle ?? Number.NaN });
          }
        }
        sync.update(world, 1);
        scene.updateMatrixWorld(true);
        for (const [bolt, barrelPose] of fired) {
          seen.add(bolt);
          const projectile = world.get(bolt, Projectile);
          if (projectile === undefined) throw new Error('not a projectile');
          // The sim only fires with the barrel on its launch pitch, and records the pose it fired at.
          const aim = landingOf(world, bolt);
          expect(Math.abs(barrelPose.pitch - launchPitch(position, aim))).toBeLessThanOrEqual(TOWER_PITCH_TOLERANCE);
          expect(projectile.launchAngle).toBe(barrelPose.yaw);
          expect(projectile.launchPitch).toBe(barrelPose.pitch);

          const object = objectOf(sync, bolt);
          if (projectile.launchTick === selectClock(world).tick) {
            // Fired on the tick this frame shows: it sits at the drawn muzzle tip, along the drawn barrel.
            onFrame++;
            const barrel = barrelOf(sync, tower);
            barrel.localToWorld(tip.set(BARREL_LENGTH, 0, 0));
            expect(object.position.distanceTo(tip)).toBeLessThan(1e-9);
            expect(barrel.rotation.z).toBeCloseTo(barrelPose.pitch, 12);
            expect(wrapped(objectOf(sync, tower).rotation.y - toSceneYaw(barrelPose.yaw))).toBeCloseTo(0, 12);
            expect(object.rotation.z).toBeCloseTo(barrelPose.pitch, 9);
            continue;
          }
          // Fired on an earlier tick of the frame: drawn on the arc that leaves the barrel as it stood on that tick.
          late++;
          const drawn = world.get(bolt, Position);
          if (drawn === undefined) throw new Error('no bolt position');
          const travelled = Math.hypot(drawn.x - position.x, drawn.y - position.y);
          const progress = travelled / (travelled + Math.hypot(aim.x - drawn.x, aim.y - drawn.y));
          const pose = boltPose(muzzleTip(position, barrelPose.yaw, barrelPose.pitch), aim, progress);
          expect(object.position.distanceTo(toScene(pose.x, pose.y, pose.height, expected))).toBeLessThan(1e-9);
          expect(object.rotation.z).toBeCloseTo(pose.pitch, 9);
        }
      }
      expect(onFrame).toBeGreaterThan(10);
      if (speed > 1) expect(late).toBeGreaterThan(10);
    }
  }, LONG_TEST_TIMEOUT_MS);

  it('launches each bolt from the drawn muzzle tip at the barrel pitch, straight at its landing point, and ends it near HIT_HEIGHT', () => {
    const { world, tower, scene, sync } = game();
    const seen = new Set<Entity>();
    const tip = new Vector3();
    const barrelAxis = new Vector3();
    const boltAxis = new Vector3();
    let launched = 0;
    let landed = 0;
    let previous = new Map<Entity, Object3D>();
    for (let tick = 0; tick < 4800; tick++) {
      step(world);
      // A tower mid-turn is drawn behind its sim heading; launches early and late in a tick must both line up.
      const alpha = tick % 2 === 0 ? 0.1 : 0.9;
      sync.update(world, alpha);
      scene.updateMatrixWorld(true);

      for (const [bolt, object] of previous) {
        if (sync.objectFor(bolt) !== undefined) continue;
        // Gone: its last drawn frame was up to a tick short of where it touched a body or landed, near head height.
        // Descending at the end of its arc, that tick (plus the brute's body radius) can put it up to ~0.3 higher.
        expect(object.position.y).toBeLessThan(HIT_HEIGHT + 0.35);
        landed++;
      }
      previous = new Map();
      for (const bolt of bolts(world)) {
        const object = objectOf(sync, bolt);
        previous.set(bolt, object);
        if (seen.has(bolt)) continue;
        seen.add(bolt);
        launched++;
        const barrel = barrelOf(sync, tower);
        barrel.localToWorld(tip.set(BARREL_LENGTH, 0, 0));
        expect(object.position.distanceTo(tip)).toBeLessThan(1e-9);
        // Seen from above it heads straight for its landing point, which the barrel as drawn points at to within a
        // tick's turn (a tower mid-turn is drawn behind its sim heading) plus the aim tolerance.
        const land = landingOf(world, bolt);
        expect(-object.rotation.y).toBeCloseTo(Math.atan2(land.y - object.position.z, land.x - object.position.x), 9);
        barrelAxis.set(1, 0, 0).transformDirection(barrel.matrixWorld);
        boltAxis.set(1, 0, 0).transformDirection(object.matrixWorld);
        expect(boltAxis.angleTo(barrelAxis)).toBeLessThan(TOWER_TURN_RATE * DT + TOWER_AIM_TOLERANCE + 1e-6);
        expect(object.rotation.z).toBeCloseTo(barrel.rotation.z, 9);
      }
    }
    expect(launched).toBeGreaterThan(20);
    expect(landed).toBeGreaterThan(20);
  });

  it('never jumps between frames, through retargets, at ×1, ×2 and ×4, and holds still while paused', () => {
    for (const speed of [1, 2, 4]) {
      const { world, tower, sync } = game();
      let pitch = 0;
      let retargets = 0;
      let lastTarget: Entity | null = null;
      const drawn = new Map<Entity, Vector3>();
      // A bolt is drawn on the straight line from the muzzle tip to its landing point. Per unit of progress it moves d
      // (muzzle to landing); progress advances flown / D a frame, D the sim's flight from where the bolt was first seen
      // to the landing point. The tip is ≥ 0.45 tiles out along the shot line (pivot offset plus the barrel at 30°)
      // and the bolt is first seen ≤ 0.33 tiles out (2.5 ticks' flight at ×4, alpha 0.5), so d < D: the bolt moves
      // under `flown` at every speed. A real jump moves tiles a frame.
      for (let frame = 0; frame < 4800 / speed; frame++) {
        for (let i = 0; i < speed; i++) step(world);
        sync.update(world, 0.5);
        const target = world.get(tower, Tower)?.target ?? null;
        if (target !== null && lastTarget !== null && target !== lastTarget) retargets++;
        lastTarget = target;

        const next = barrelOf(sync, tower).rotation.z;
        expect(Math.abs(next - pitch)).toBeLessThanOrEqual(TOWER_PITCH_RATE * speed * DT + 1e-12);
        pitch = next;

        for (const bolt of bolts(world)) {
          const position = objectOf(sync, bolt).position;
          const before = drawn.get(bolt);
          drawn.set(bolt, position.clone());
          if (before === undefined) continue;
          const ground = (world.get(bolt, Projectile)?.tilesPerSecond ?? 0) * speed * DT;
          expect(Math.hypot(position.x - before.x, position.z - before.z)).toBeLessThan(ground);
          // Shots here are well over a tile, so even the dive onto a head below the muzzle stays under 45°.
          expect(Math.abs(position.y - before.y)).toBeLessThan(ground);
        }
      }
      expect(retargets).toBeGreaterThan(5);

      // Paused: the same tick and alpha, frame after frame.
      const held = barrelOf(sync, tower).rotation.z;
      for (let i = 0; i < 10; i++) sync.update(world, 0.5);
      expect(barrelOf(sync, tower).rotation.z).toBe(held);
    }
  });

  it("at ×4, launches a bolt along its tower's fire-tick facing, though the tower turns away in the same frame", () => {
    const { world, tower, sync } = game();
    const position = world.get(tower, Position);
    const facing = world.get(tower, Facing);
    if (position === undefined || facing === undefined) throw new Error('no tower');
    const off = (yaw: number, heading: number): number => Math.abs(wrapped(yaw - heading));
    let checked = 0;
    for (let frame = 0; frame < 36_000 / 4 && checked < 5; frame++) {
      // A ×4 frame whose first tick fires a bolt.
      step(world);
      const [bolt] = bolts(world).filter((entity) => sync.objectFor(entity) === undefined);
      if (bolt === undefined) {
        for (let i = 0; i < 3; i++) step(world);
        sync.update(world, 0.5);
        continue;
      }
      const projectile = world.get(bolt, Projectile);
      if (projectile === undefined) throw new Error('not a projectile');
      const heading = Math.atan2(projectile.landY - position.y, projectile.landX - position.x);
      // Swing the head 60° off, as a retarget after a kill does; it turns back only 12° in the frame's other 3 ticks.
      facing.angle = heading + 60 * DEG;
      for (let i = 0; i < 3; i++) step(world);
      sync.update(world, 0.5);
      if (!world.exists(bolt)) continue;
      checked++;
      expect(off(-objectOf(sync, tower).rotation.y, heading)).toBeGreaterThan(45 * DEG);
      expect(off(-objectOf(sync, bolt).rotation.y, heading)).toBeLessThan(TOWER_AIM_TOLERANCE + 1e-9);
    }
    expect(checked).toBeGreaterThanOrEqual(5);
  });

  it('draws a bolt first seen k ticks after launch on the same arc as one drawn from launch (#160)', () => {
    const lag = TOWER_TURN_RATE * DT * 0.5;
    const pitchLag = TOWER_PITCH_RATE * DT * 0.5;
    let compared = 0;
    for (const k of [1, 3, 10]) {
      // Two identical games: one drawn every tick, one not drawn at all until k ticks after a launch.
      const every = game();
      const late = game();
      let bolt: Entity | undefined;
      let launchTick = 0;
      for (let tick = 1; bolt === undefined || tick <= launchTick + k + 40; tick++) {
        step(every.world);
        step(late.world);
        every.sync.update(every.world, 0.5);
        if (bolt === undefined) {
          bolt = bolts(every.world)[0];
          launchTick = tick;
          continue;
        }
        if (tick < launchTick + k) continue;
        late.sync.update(late.world, 0.5);
        if (!every.world.exists(bolt)) break;
        const drawn = objectOf(every.sync, bolt);
        const first = objectOf(late.sync, bolt);
        // Seen on its fire tick, a bolt leaves the barrel as drawn, which a tower mid-turn draws up to `lag` behind its
        // fire-tick facing and a barrel still tilting up to `pitchLag` behind its pitch (the pitch gate lets it fire
        // within a degree); seen later, it leaves along that facing and pitch. Nothing else may differ.
        const reach = BARREL_PIVOT_OFFSET + BARREL_LENGTH;
        expect(Math.abs(first.position.y - drawn.position.y)).toBeLessThan(pitchLag * reach);
        expect(first.position.distanceTo(drawn.position)).toBeLessThan((lag + pitchLag) * reach);
        expect(Math.abs(first.rotation.y - drawn.rotation.y)).toBeLessThan(lag);
        expect(Math.abs(first.rotation.z - drawn.rotation.z)).toBeLessThan(pitchLag);
        compared++;
      }
    }
    expect(compared).toBeGreaterThan(30);
  });

  it("rebuilds a late-seen bolt's launch level from where it is first seen when its tower is gone", () => {
    const { world, tower, sync } = game();
    let bolt: Entity | undefined;
    while (bolt === undefined) {
      step(world);
      bolt = bolts(world)[0];
    }
    step(world);
    step(world);
    world.destroy(tower);
    const position = world.get(bolt, Position);
    if (position === undefined) throw new Error('no bolt position');
    expect(() => sync.update(world, 1)).not.toThrow();
    const object = objectOf(sync, bolt);
    expect(object.position.toArray()).toEqual([position.x, MUZZLE_HEIGHT, position.y]);
    expect(object.rotation.z).toBeCloseTo(0, 9);
  });

  it('holds the barrel at its last tilt once its target is lost, as the sim does (#166)', () => {
    const { world, tower, sync } = game();
    while (world.get(tower, Tower)?.target == null || barrelOf(sync, tower).rotation.z < 10 * DEG) {
      step(world);
      sync.update(world, 0.5);
    }

    // Clear the field: the next spawn takes seconds to walk into range.
    for (const [entity] of [...world.query(Position)]) if (entity !== tower) world.destroy(entity);
    step(world);
    sync.update(world, 0.5);
    const held = barrelOf(sync, tower).rotation.z;
    for (let frame = 0; frame < 30; frame++) {
      step(world);
      sync.update(world, 0.5);
      expect(world.get(tower, Tower)?.target).toBeNull();
      expect(barrelOf(sync, tower).rotation.z).toBe(held);
    }
    expect(held).toBeGreaterThan(10 * DEG);
  });

  it("launches a bolt whose source has no muzzle level from the bolt's own position, straight at its landing point", () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const world = createWorld({ seed: 1 });
    const bolt = world.create();
    world.add(bolt, Position, { x: 0, y: 0 });
    world.add(bolt, Facing, { angle: Math.PI / 4 });
    // Its source is not a tower, and its target is gone; it still flies to its landing point.
    world.add(bolt, Projectile, {
      source: bolt,
      target: bolt + 1,
      damage: 1,
      onHit: null,
      tilesPerSecond: 8,
      launchX: 0,
      launchY: 0,
      landX: 4,
      landY: 0,
      launchAngle: Math.PI / 4,
      launchPitch: 0,
      launchTick: 0,
    });
    world.add(bolt, Renderable, { assetId: 'projectile.bolt' });
    const sync = new EntitySync(new Group());

    sync.update(world, 0);
    const object = objectOf(sync, bolt);
    expect(object.position.toArray()).toEqual([0, MUZZLE_HEIGHT, 0]);
    expect(object.rotation.y).toBeCloseTo(toSceneYaw(0), 9);
    expect(object.rotation.z).toBeCloseTo(0, 9);

    // Later frames stay on the arc from that launch.
    const launch = { x: 0, y: 0, height: MUZZLE_HEIGHT, yaw: Math.PI / 4, pitch: 0 };
    world.add(bolt, Position, { x: 2, y: 0 });
    sync.update(world, 0);
    const expected = boltPose(launch, { x: 4, y: 0 }, 0.5);
    expect(object.position.x).toBeCloseTo(expected.x, 9);
    expect(object.position.y).toBeCloseTo(expected.height, 9);
    expect(object.position.z).toBeCloseTo(expected.y, 9);
  });

  it('forgets a bolt once its entity is gone', () => {
    const world = createWorld({ seed: 1 });
    const bolt = world.create();
    world.add(bolt, Position, { x: 0, y: 0 });
    world.add(bolt, Facing, { angle: 0 });
    world.add(bolt, Projectile, {
      source: bolt,
      target: bolt,
      damage: 1,
      onHit: null,
      tilesPerSecond: 8,
      launchX: 0,
      launchY: 0,
      landX: 4,
      landY: 0,
      launchAngle: 0,
      launchPitch: 0,
      launchTick: 0,
    });
    world.add(bolt, Renderable, { assetId: 'projectile.bolt' });
    const sync = new EntitySync(new Group());
    sync.update(world, 0);
    expect(sync.size).toBe(1);
    world.destroy(bolt);
    sync.update(world, 1);
    expect(sync.size).toBe(0);
  });
});

describe('EntitySync barrel recoil', () => {
  /** The game's tower, drawn by `sync`, which gets each frame's events, and by `still`, which never does. */
  interface Game {
    readonly world: World;
    readonly tower: Entity;
    readonly scene: Group;
    readonly sync: EntitySync;
    readonly still: EntitySync;
  }

  function game(): Game {
    const world = createWorld({ seed: 1 });
    setupGame(world);
    const [tower] = [...world.query(Tower)].map(([entity]) => entity);
    if (tower === undefined) throw new Error('no tower');
    const scene = new Group();
    return { world, tower, scene, sync: new EntitySync(scene), still: new EntitySync(new Group()) };
  }

  function barrelOf(sync: EntitySync, tower: Entity): Object3D {
    const barrel = objectOf(sync, tower).getObjectByName('barrel');
    if (barrel === undefined) throw new Error('no barrel');
    return barrel;
  }

  /** Steps `ticks` ticks as one frame; returns the frame's events. */
  function frame(world: World, ticks: number): GameEvent[] {
    const events: GameEvent[] = [];
    for (let i = 0; i < ticks; i++) {
      step(world);
      events.push(...selectEvents(world));
    }
    return events;
  }

  /** Runs frames of `speed` ticks until one holds a `towerFired`; returns that frame's events and the shot. */
  function untilShot(world: World, speed: number): { events: GameEvent[]; shot: GameEvent & { type: 'towerFired' } } {
    for (let i = 0; i < 3600; i++) {
      const events = frame(world, speed);
      for (const event of events) if (event.type === 'towerFired') return { events, shot: event };
    }
    throw new Error('no shot');
  }

  /** Draws both syncs, and expects `sync`'s barrel to be `still`'s slid back along its pitched axis by `kick`. */
  function expectKick({ world, tower, sync, still }: Game, alpha: number, events: readonly GameEvent[], kick: number): void {
    sync.handle(events, selectMap(world).crater);
    sync.update(world, alpha);
    still.update(world, alpha);
    const recoiled = barrelOf(sync, tower);
    const rest = barrelOf(still, tower);
    // Pitch and yaw are the sim's, untouched by recoil.
    expect(recoiled.rotation.z).toBe(rest.rotation.z);
    expect(objectOf(sync, tower).rotation.y).toBe(objectOf(still, tower).rotation.y);
    const pitch = rest.rotation.z;
    expect(recoiled.position.x).toBeCloseTo(rest.position.x - kick * Math.cos(pitch), 12);
    expect(recoiled.position.y).toBeCloseTo(rest.position.y - kick * Math.sin(pitch), 12);
    expect(recoiled.position.z).toBe(rest.position.z);
  }

  it('kicks back on the shot tick, eases back over RECOIL_TICKS of game time, and holds while paused', () => {
    const g = game();
    const { world } = g;
    expectKick(g, 0.5, [], 0);
    const { events, shot } = untilShot(world, 1);
    expect(selectClock(world).tick).toBe(shot.tick);
    expectKick(g, 0, events, RECOIL_DISTANCE);

    const partway = recoilOffset(5.5);
    expect(partway).toBeGreaterThan(0);
    expect(partway).toBeLessThan(RECOIL_DISTANCE);
    expectKick(g, 0.5, frame(world, 5), partway);

    // Paused: the tick and alpha hold, and so does the kick, frame after frame.
    enqueueCommand(world, { type: 'togglePause' });
    expectKick(g, 0.5, frame(world, 1), recoilOffset(selectClock(world).tick - shot.tick + 0.5));
    expect(selectClock(world).paused).toBe(true);
    const held = barrelOf(g.sync, g.tower).position.clone();
    for (let i = 0; i < 10; i++) {
      expectKick(g, 0.5, frame(world, 1), recoilOffset(selectClock(world).tick - shot.tick + 0.5));
      expect(barrelOf(g.sync, g.tower).position.equals(held)).toBe(true);
    }
    expect(held.distanceTo(barrelOf(g.still, g.tower).position)).toBeGreaterThan(0);
    enqueueCommand(world, { type: 'togglePause' });

    frame(world, RECOIL_TICKS);
    expect(selectClock(world).tick - shot.tick).toBeGreaterThanOrEqual(RECOIL_TICKS);
    expectKick(g, 0, [], 0);
    // Exactly back at rest, where the model built it.
    expect(barrelOf(g.sync, g.tower).position.toArray()).toEqual(barrelOf(g.still, g.tower).position.toArray());
  });

  it('at ×2 and ×4, draws a shot from an earlier tick of the frame already partway through its recoil', () => {
    for (const speed of [2, 4]) {
      const g = game();
      let late = 0;
      for (let i = 0; i < 20; i++) {
        const { events, shot } = untilShot(g.world, speed);
        const elapsed = selectClock(g.world).tick - shot.tick + 0.5;
        if (elapsed >= 1) late++;
        expectKick(g, 0.5, events, recoilOffset(elapsed));
      }
      expect(late).toBeGreaterThan(5);
    }
  });

  it('launches the bolt from the muzzle tip at rest, not the recoiled one', () => {
    const g = game();
    const { world, tower, scene, sync, still } = g;
    const { events, shot } = untilShot(world, 1);
    expectKick(g, 1, events, recoilOffset(1));
    scene.updateMatrixWorld(true);
    const bolt = [...world.query(Projectile)].find(([, projectile]) => projectile.launchTick === shot.tick)?.[0];
    if (bolt === undefined) throw new Error('no bolt');
    const position = world.get(tower, Position);
    if (position === undefined) throw new Error('no tower position');
    const tip = muzzleTip(position, shot.angle, shot.pitch);
    const drawn = objectOf(sync, bolt).position;
    expect(drawn.distanceTo(toScene(tip.x, tip.y, tip.height, new Vector3()))).toBeLessThan(1e-9);
    expect(drawn.distanceTo(objectOf(still, bolt).position)).toBeLessThan(1e-12);
    // While the drawn barrel's tip is kicked back behind it.
    const recoiledTip = barrelOf(sync, tower).localToWorld(new Vector3(BARREL_LENGTH, 0, 0));
    expect(recoiledTip.distanceTo(drawn)).toBeCloseTo(recoilOffset(1), 9);
  });

  it('forgets shots on clear(), so a new world starts at rest', () => {
    const g = game();
    const { events } = untilShot(g.world, 1);
    g.sync.handle(events, selectMap(g.world).crater);
    g.sync.clear();
    expectKick(g, 0, [], 0);
  });
});

describe('EntitySync facing', () => {
  it('turns a model facing +x to the sim heading (π/2 faces sim +y, scene +z)', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const world = createWorld({ seed: 1 });
    const entity = world.create();
    world.add(entity, Position, { x: 1, y: 1 });
    world.add(entity, Facing, { angle: Math.PI / 2 });
    world.add(entity, Renderable, { assetId: 'test.sync' });

    const sync = new EntitySync(new Group());
    sync.update(world, 1);

    const object = sync.objectFor(entity);
    if (object === undefined) throw new Error('no object for entity');
    const forward = new Vector3(1, 0, 0).applyEuler(object.rotation);
    expect(forward.x).toBeCloseTo(0, 9);
    expect(forward.z).toBeCloseTo(1, 9);
  });

  it('interpolates from PreviousFacing to Facing the short way across ±180°', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const world = createWorld({ seed: 1 });
    const entity = world.create();
    world.add(entity, Position, { x: 1, y: 1 });
    world.add(entity, PreviousFacing, { angle: (170 * Math.PI) / 180 });
    world.add(entity, Facing, { angle: (-170 * Math.PI) / 180 });
    world.add(entity, Renderable, { assetId: 'test.sync' });

    const sync = new EntitySync(new Group());
    sync.update(world, 0.5);

    const object = sync.objectFor(entity);
    if (object === undefined) throw new Error('no object for entity');
    // Halfway through a 20° turn across the wrap faces sim -x (scene -x), not +x the long way round.
    const forward = new Vector3(1, 0, 0).applyEuler(object.rotation);
    expect(forward.x).toBeCloseTo(-1, 9);
    expect(forward.z).toBeCloseTo(0, 9);
  });
});

describe('EntitySync', () => {
  it('creates, interpolates and removes objects for renderable entities', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {}); // placeholder warning for the unregistered test asset
    const world = createWorld({ seed: 1 });
    const moving = world.create();
    world.add(moving, Position, { x: 4, y: 2 });
    world.add(moving, PreviousPosition, { x: 2, y: 2 });
    world.add(moving, Renderable, { assetId: 'test.sync' });
    const still = world.create();
    world.add(still, Position, { x: 1, y: 3 });
    world.add(still, Renderable, { assetId: 'test.sync' });
    const invisible = world.create();
    world.add(invisible, Position, { x: 0, y: 0 });

    const scene = new Group();
    const sync = new EntitySync(scene);
    sync.update(world, 0.25);

    expect(scene.children).toHaveLength(2);
    // Sim (x, y) maps to scene (x, 0, y); alpha 0.25 is a quarter of the way from previous to current.
    expect(sync.objectFor(moving)?.position.toArray()).toEqual([2.5, 0, 2]);
    // Without PreviousPosition the object sits at Position.
    expect(sync.objectFor(still)?.position.toArray()).toEqual([1, 0, 3]);

    const object = sync.objectFor(moving);
    sync.update(world, 1);
    expect(sync.objectFor(moving)).toBe(object);
    expect(object?.position.toArray()).toEqual([4, 0, 2]);

    world.destroy(moving);
    sync.update(world, 1);
    expect(sync.size).toBe(1);
    expect(scene.children).toHaveLength(1);
    expect(sync.objectFor(moving)).toBeUndefined();
  });
});

describe('EntitySync health bars', () => {
  // An enemy model's healthBarAnchor height, read from the model as sync does.
  function anchorHeightOf(assetId: string): number {
    const sync = new EntitySync(new Group());
    const world = createWorld({ seed: 1 });
    const enemy = world.create();
    world.add(enemy, Position, { x: 0, y: 0 });
    world.add(enemy, Renderable, { assetId });
    sync.update(world, 0);
    const anchor = sync.objectFor(enemy)?.getObjectByName('healthBarAnchor');
    if (anchor === undefined) throw new Error(`${assetId} has no healthBarAnchor`);
    return anchor.position.y;
  }
  const anchorHeights = new Map(['enemy.grunt', 'enemy.brute'].map((assetId) => [assetId, anchorHeightOf(assetId)]));
  const anchorHeight = anchorHeightOf('enemy.grunt');
  const camera = createIsoCamera().camera;

  function barOf(sync: EntitySync, entity: Entity): Object3D {
    const bar = sync.healthBarFor(entity);
    if (bar === undefined) throw new Error(`no health bar for ${entity}`);
    return bar;
  }

  function fillWidth(bar: Object3D): number {
    const fill = bar.getObjectByName('fill');
    if (fill === undefined) throw new Error('bar has no fill');
    return fill.visible ? fill.scale.x : 0;
  }

  function enemies(world: World): Entity[] {
    return [...world.query(Health)].map(([entity]) => entity);
  }

  // Per-frame bar invariants as plain comparisons: an `expect` per enemy per property over thousands of
  // frames was ~75% of the test's run time (#126). Returns a description of each broken invariant.
  function barFaults(world: World, scene: Group, sync: EntitySync, barsSeen: Map<Entity, Object3D>): string[] {
    const faults: string[] = [];
    const alive = enemies(world);
    const barCount = scene.children.reduce((n, child) => (child.name === 'indicator.healthbar' ? n + 1 : n), 0);
    if (barCount !== alive.length) faults.push(`${barCount} bars for ${alive.length} enemies`);
    for (const enemy of alive) {
      const bar = sync.healthBarFor(enemy);
      const model = sync.objectFor(enemy);
      if (bar === undefined || model === undefined) {
        faults.push(`enemy ${enemy}: no bar or no model`);
        continue;
      }
      // Same bar every frame: none rebuilt, and not a child of the model, so it never takes the model's yaw.
      const seen = barsSeen.get(enemy);
      if (seen !== undefined && seen !== bar) faults.push(`enemy ${enemy}: bar rebuilt`);
      barsSeen.set(enemy, bar);
      if (bar.parent !== scene) faults.push(`enemy ${enemy}: bar parented to '${bar.parent?.name ?? 'nothing'}', not the scene`);
      const at = bar.position;
      // Each type at its own model's anchor: a brute's bar sits higher than a grunt's.
      const height = anchorHeights.get(world.get(enemy, Renderable)?.assetId ?? '');
      if (at.x !== model.position.x || at.y !== height || at.z !== model.position.z) {
        faults.push(`enemy ${enemy}: bar at [${at.toArray().join(', ')}], expected [${model.position.x}, ${height}, ${model.position.z}]`);
      }
      const offCamera = bar.quaternion.angleTo(camera.quaternion);
      if (!(offCamera < 1e-9)) faults.push(`enemy ${enemy}: bar ${offCamera} rad off camera-facing`);
    }
    return faults;
  }

  it('keeps one camera-facing bar per enemy at its anchor height over the drawn position, filled to its health', () => {
    const world = createWorld({ seed: 1 });
    setupGame(world);
    const scene = new Group();
    const sync = new EntitySync(scene);
    const barsSeen = new Map<Entity, Object3D>();
    const yaws = new Set<number>();
    let hits = 0;
    let kills = 0;
    let leaks = 0;
    const covered = (): boolean => yaws.size > 20 && hits > 50 && kills > 5 && leaks > 0;
    // Stops once the run covers the corners (many headings), hits, kills and leaks; 10,000 ticks is the cap.
    for (let tick = 0; tick < 10_000 && !covered(); tick++) {
      step(world);
      const alpha = (tick % 4) / 4;
      sync.update(world, alpha);

      for (const event of selectEvents(world)) {
        if (event.type === 'enemyHit' && world.exists(event.entity)) {
          // The fill drops on the frame the hit lands (when the hit effect fires).
          const health = world.get(event.entity, Health);
          if (health === undefined) throw new Error('hit enemy has no Health');
          // A hit on armour takes no health (#645), and the bar shows health alone until it gains an armour segment.
          if (event.damage > 0) expect(health.current).toBeLessThan(health.max);
          else expect(event.armourDamage).toBeGreaterThan(0);
          expect(fillWidth(barOf(sync, event.entity))).toBeCloseTo((health.current / health.max) * HEALTH_BAR_WIDTH, 12);
          hits++;
        }
        if (event.type === 'enemyKilled' || event.type === 'enemyLeaked') {
          if (event.type === 'enemyKilled') kills++;
          else leaks++;
          expect(sync.healthBarFor(event.entity)).toBeUndefined();
          expect(scene.children).not.toContain(barsSeen.get(event.entity));
        }
      }

      expect(barFaults(world, scene, sync, barsSeen), `tick ${tick}`).toEqual([]);
      for (const enemy of enemies(world)) yaws.add(Math.round(objectOf(sync, enemy).rotation.y * 100));
    }
    expect(yaws.size).toBeGreaterThan(20);
    expect(hits).toBeGreaterThan(50);
    expect(kills).toBeGreaterThan(5);
    expect(leaks).toBeGreaterThan(0);
  });

  it('puts the bar over the interpolated position, facing the camera whatever the facing', () => {
    const world = createWorld({ seed: 1 });
    const enemy = world.create();
    world.add(enemy, PreviousPosition, { x: 2, y: 2 });
    world.add(enemy, Position, { x: 4, y: 2 });
    world.add(enemy, PreviousFacing, { angle: 0 });
    world.add(enemy, Facing, { angle: Math.PI / 2 });
    world.add(enemy, Health, { current: 6, max: 8 });
    world.add(enemy, Renderable, { assetId: 'enemy.grunt' });
    const sync = new EntitySync(new Group());

    sync.update(world, 0.25);
    const bar = barOf(sync, enemy);
    expect(bar.position.toArray()).toEqual([2.5, anchorHeight, 2]);
    const facing = new Quaternion().copy(bar.quaternion);
    // Its face (+z) points at the camera.
    const normal = new Vector3(0, 0, 1).applyQuaternion(bar.quaternion);
    const toCamera = new Vector3(0, 0, 1).applyQuaternion(camera.quaternion);
    expect(normal.angleTo(toCamera)).toBeLessThan(1e-9);
    expect(fillWidth(bar)).toBeCloseTo(0.75 * HEALTH_BAR_WIDTH, 12);

    sync.update(world, 0.75);
    expect(objectOf(sync, enemy).rotation.y).not.toBeCloseTo(0, 3);
    expect(bar.quaternion.equals(facing)).toBe(true);
    expect(bar.position.toArray()).toEqual([3.5, anchorHeight, 2]);
  });

  it('shows no bar without Health or without an anchor, and drops it when Health goes', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const world = createWorld({ seed: 1 });
    const unanchored = world.create();
    world.add(unanchored, Position, { x: 0, y: 0 });
    world.add(unanchored, Health, { current: 1, max: 1 });
    world.add(unanchored, Renderable, { assetId: 'test.sync' });
    const healthy = world.create();
    world.add(healthy, Position, { x: 1, y: 0 });
    world.add(healthy, Health, { current: 1, max: 1 });
    world.add(healthy, Renderable, { assetId: 'enemy.grunt' });
    const scene = new Group();
    const sync = new EntitySync(scene);

    sync.update(world, 0);
    expect(sync.healthBarFor(unanchored)).toBeUndefined();
    const bar = barOf(sync, healthy);
    expect(fillWidth(bar)).toBe(HEALTH_BAR_WIDTH);

    world.remove(healthy, Health);
    sync.update(world, 0);
    expect(sync.healthBarFor(healthy)).toBeUndefined();
    expect(scene.children).not.toContain(bar);
  });

  it('clears every bar on clear(), as on restart', () => {
    const world = createWorld({ seed: 1 });
    setupGame(world);
    const scene = new Group();
    const sync = new EntitySync(scene);
    for (let tick = 0; tick < 600; tick++) step(world);
    sync.update(world, 0);
    const alive = enemies(world);
    expect(alive.length).toBeGreaterThan(1);
    const bars = alive.map((enemy) => barOf(sync, enemy));

    sync.clear();
    expect(scene.children).toHaveLength(0);
    for (const enemy of alive) expect(sync.healthBarFor(enemy)).toBeUndefined();
    for (const bar of bars) expect(bar.parent).toBeNull();
  });
});

/** A buildable tile in the start region, off the lanes and the crater: its tile (7, 7). */
function freeTile(world: World): { x: number; y: number } {
  const { regions, start } = selectMap(world);
  const core = regions[start]?.core;
  if (core === undefined) throw new Error('no start region');
  return { x: core.x + 5, y: core.y + 5 };
}

describe('EntitySync landing drop', () => {
  /** A set-up game with a tower placed on a free tile, its command applied in a running step. */
  function placed(): { world: World; entity: Entity; durationTicks: number } {
    const world = createWorld({ seed: 1 });
    setupGame(world);
    enqueueCommand(world, { type: 'placeTower', ...freeTile(world) });
    step(world);
    const [found] = [...world.query(Landing)];
    if (found === undefined) throw new Error('no landing tower');
    return { world, entity: found[0], durationTicks: found[1].durationTicks };
  }

  it('eases in from TOWER_DROP_HEIGHT at progress 0 to the ground at 1', () => {
    expect(TOWER_DROP_HEIGHT).toBe(0.75);
    expect(dropHeight(0)).toBe(TOWER_DROP_HEIGHT);
    expect(dropHeight(0.5)).toBeCloseTo(TOWER_DROP_HEIGHT * 0.75);
    expect(dropHeight(1)).toBe(0);
    // Ease-in: the second half of the drop covers more height than the first.
    expect(dropHeight(0.5) - dropHeight(1)).toBeGreaterThan(dropHeight(0) - dropHeight(0.5));
  });

  it('measures progress from the tick after placing, clamped to [0, 1]', () => {
    const durationTicks = 20;
    expect(landingProgress({ elapsedTicks: 0, durationTicks }, 0.7)).toBe(0);
    expect(landingProgress({ elapsedTicks: 1, durationTicks }, 0)).toBe(0);
    expect(landingProgress({ elapsedTicks: 11, durationTicks }, 0)).toBe(0.5);
    expect(landingProgress({ elapsedTicks: 20, durationTicks }, 1)).toBe(1);
    expect(landingProgress({ elapsedTicks: 21, durationTicks }, 0.5)).toBe(1);
  });

  it('draws a placed tower falling smoothly onto its tile, touching down on a tick boundary with no pop', () => {
    const { world, entity, durationTicks } = placed();
    const sync = new EntitySync(new Group());

    // Pending until the next step starts the drop: on the ground, where the placement ghost was.
    sync.update(world, 0.5);
    expect(objectOf(sync, entity).position.y).toBe(0);
    step(world);

    const heights: number[] = [];
    for (let i = 0; i < durationTicks + 3; i++) {
      for (const alpha of [0, 0.5, 1]) {
        sync.update(world, alpha);
        heights.push(objectOf(sync, entity).position.y);
      }
      step(world);
    }

    expect(heights[0]).toBe(TOWER_DROP_HEIGHT);
    expect(world.get(entity, Landing)).toBeUndefined();
    expect(heights.at(-1)).toBe(0);
    for (let i = 1; i < heights.length; i++) {
      const before = heights[i - 1] ?? Number.NaN;
      const after = heights[i] ?? Number.NaN;
      expect(after).toBeLessThanOrEqual(before);
      // The steepest half tick of an ease-in from H over d ticks falls H / d; anything more is a pop.
      expect(before - after).toBeLessThanOrEqual(TOWER_DROP_HEIGHT / durationTicks + 1e-9);
    }
  });

  it('keeps a tower placed while paused on the ground, then starts the drop at the top on unpause', () => {
    const world = createWorld({ seed: 1 });
    setupGame(world);
    enqueueCommand(world, { type: 'togglePause' });
    step(world);
    enqueueCommand(world, { type: 'placeTower', ...freeTile(world) });
    step(world);
    const [found] = [...world.query(Landing)];
    if (found === undefined) throw new Error('no landing tower');
    const [entity] = found;
    const sync = new EntitySync(new Group());

    for (let i = 0; i < 5; i++) {
      for (const alpha of [0, 0.5, 1]) {
        sync.update(world, alpha);
        expect(objectOf(sync, entity).position.y).toBe(0);
      }
      step(world);
    }

    // The unpausing step only applies the command; the drop's first tick is the step after.
    enqueueCommand(world, { type: 'togglePause' });
    step(world);
    sync.update(world, 0.5);
    expect(objectOf(sync, entity).position.y).toBe(0);
    step(world);
    expect(world.get(entity, Landing)?.elapsedTicks).toBe(1);
    sync.update(world, 0);
    expect(objectOf(sync, entity).position.y).toBe(TOWER_DROP_HEIGHT);
    sync.update(world, 0.5);
    const justBelow = objectOf(sync, entity).position.y;
    expect(justBelow).toBeLessThan(TOWER_DROP_HEIGHT);
    expect(justBelow).toBeGreaterThan(TOWER_DROP_HEIGHT * 0.99);
  });

  it('holds the drop still while paused', () => {
    const { world, entity } = placed();
    for (let i = 0; i < 5; i++) step(world);
    enqueueCommand(world, { type: 'togglePause' });
    step(world);
    const sync = new EntitySync(new Group());

    sync.update(world, 0.4);
    const frozen = objectOf(sync, entity).position.y;
    for (let i = 0; i < 10; i++) step(world);
    sync.update(world, 0.4);

    expect(frozen).toBeGreaterThan(0);
    expect(frozen).toBeLessThan(TOWER_DROP_HEIGHT);
    expect(objectOf(sync, entity).position.y).toBe(frozen);
  });
});

describe('EntitySync walk', () => {
  /** Each walking model's own pose setter and stride, from art, with a reference model to pose for comparison. */
  const WALKERS = {
    'enemy.grunt': { reference: createGrunt(), setPhase: setWalkPhase, stride: GRUNT_STRIDE },
    'enemy.brute': { reference: createBrute(), setPhase: setBruteWalkPhase, stride: BRUTE_STRIDE },
  } as const;
  type WalkerId = keyof typeof WALKERS;
  function isWalker(assetId: string): assetId is WalkerId {
    return Object.hasOwn(WALKERS, assetId);
  }

  /** The model's morph pose: what its walk-phase setter writes. */
  function poseOf(object: Object3D): number[] {
    if (!(object instanceof Mesh) || object.morphTargetInfluences === undefined) throw new Error('not a posed mesh');
    return [...object.morphTargetInfluences];
  }

  /** Comparisons, not an `expect` per influence: these run every frame for every walker. */
  function phaseFault(object: Object3D, assetId: WalkerId, phase: number): string | undefined {
    const { reference, setPhase } = WALKERS[assetId];
    setPhase(reference, phase);
    const expected = poseOf(reference);
    const actual = poseOf(object);
    const off = expected.findIndex((value, i) => !(Math.abs((actual[i] ?? Number.NaN) - value) < 1e-9));
    return off === -1 ? undefined : `pose [${actual.join(', ')}], expected phase ${phase}: [${expected.join(', ')}]`;
  }

  function addWalker(world: World, assetId: WalkerId, tilesPerSecond: number): Entity {
    const entity = world.create();
    world.add(entity, Position, { x: 0, y: 0 });
    world.add(entity, PreviousPosition, { x: 0, y: 0 });
    world.add(entity, Facing, { angle: 0 });
    world.add(entity, PathProgress, { lane: 0, distance: 0 });
    world.add(entity, Speed, { tilesPerSecond });
    world.add(entity, Renderable, { assetId });
    return entity;
  }

  it('steps each walker by its own stride, in proportion to speed: the same steps per tile at any speed', () => {
    const world = createWorld({ seed: 1 });
    const walkers = (['enemy.grunt', 'enemy.brute'] as const).flatMap((assetId) =>
      [1, 2].map((tilesPerSecond) => ({ assetId, tilesPerSecond, entity: addWalker(world, assetId, tilesPerSecond) })),
    );
    const sync = new EntitySync(new Group());
    const faults: string[] = [];
    for (let tick = 0; tick <= 60; tick++) {
      if (tick > 0) step(world);
      for (const alpha of [0, 0.25, 0.5, 0.75, 1]) {
        sync.update(world, alpha);
        // Game time drawn, in seconds; on tick 0 the walkers haven't moved yet, so they stand at phase 0.
        const seconds = Math.max(0, tick - 1 + alpha) * DT;
        // Phase is tiles walked / stride: twice the speed, twice the phase per second, and the same phase per tile.
        for (const { assetId, tilesPerSecond, entity } of walkers) {
          const fault = phaseFault(objectOf(sync, entity), assetId, (tilesPerSecond * seconds) / WALKERS[assetId].stride);
          if (fault !== undefined) faults.push(`tick ${tick}, alpha ${alpha}, ${assetId} at ${tilesPerSecond}: ${fault}`);
        }
      }
    }
    expect(faults).toEqual([]);
  });

  it('drives the brute with the brute’s stride and pose, not the grunt’s', () => {
    const world = createWorld({ seed: 1 });
    const brute = addWalker(world, 'enemy.brute', 1.5);
    const sync = new EntitySync(new Group());
    for (let i = 0; i < 20; i++) step(world);
    sync.update(world, 0.5);
    const distance = 19.5 * 1.5 * DT;
    expect(phaseFault(objectOf(sync, brute), 'enemy.brute', distance / BRUTE_STRIDE)).toBeUndefined();
    expect(phaseFault(objectOf(sync, brute), 'enemy.brute', distance / GRUNT_STRIDE)).toBeDefined();
  });

  it('walks smoothly forward at ×1, ×2 and ×4, from spawn until removed, and holds its pose while paused', () => {
    for (const speed of [1, 2, 4]) {
      const world = createWorld({ seed: 1 });
      setupGame(world);
      const sync = new EntitySync(new Group());
      const drawn = new Map<Entity, number>();
      const kinds = new Set<WalkerId>();
      const faults: string[] = [];
      // Frames at 45 Hz against 60 Hz ticks, so alpha takes many values, as the fixed-step driver gives it.
      const ticksPerFrame = (speed * TICK_RATE) / 45;
      let alpha = 0;
      for (let frame = 0; frame < 4000 / speed; frame++) {
        alpha += ticksPerFrame;
        for (; alpha >= 1; alpha -= 1) step(world);
        sync.update(world, alpha);
        for (const [entity, progress, { assetId }] of world.query(PathProgress, Renderable)) {
          if (!isWalker(assetId)) continue;
          kinds.add(assetId);
          const speedData = world.get(entity, Speed);
          const distance = drawnDistance(progress, speedData, alpha);
          const fault = phaseFault(objectOf(sync, entity), assetId, distance / WALKERS[assetId].stride);
          if (fault !== undefined) faults.push(`frame ${frame}, ${assetId} ${entity}: ${fault}`);
          const before = drawn.get(entity);
          drawn.set(entity, distance);
          if (before === undefined) continue;
          // Exactly the game time the frame covers, so never a jump or a reversal, even on a walker's last tick. A walker
          // stands still on its spawn tick, so a frame leaving the start covers less.
          const expected = (speedData?.tilesPerSecond ?? 0) * ticksPerFrame * DT;
          const walked = distance - before;
          const ok = before === 0 ? walked >= 0 && walked <= expected + 1e-9 : Math.abs(walked - expected) < 1e-9;
          if (!ok) {
            faults.push(`frame ${frame}, ${assetId} ${entity}: walked ${walked}, expected ${expected}`);
          }
        }
      }
      expect(faults).toEqual([]);
      expect(drawn.size).toBeGreaterThan(5);
      expect([...kinds].sort()).toEqual(['enemy.brute', 'enemy.grunt']);
      // Walkers were killed or leaked along the way, and none left anything behind.
      expect([...drawn.keys()].filter((entity) => sync.objectFor(entity) === undefined).length).toBeGreaterThan(0);
      expect(sync.size).toBe([...world.query(Renderable)].length);

      enqueueCommand(world, { type: 'togglePause' });
      step(world);
      sync.update(world, alpha);
      const walker = [...drawn.keys()].find((entity) => sync.objectFor(entity) !== undefined);
      if (walker === undefined) throw new Error('no walker on the path');
      const held = poseOf(objectOf(sync, walker));
      for (let i = 0; i < 10; i++) {
        step(world);
        sync.update(world, alpha);
      }
      expect(poseOf(objectOf(sync, walker))).toEqual(held);
    }
  });
});

describe('EntitySync spawn fade', () => {
  const SPEED = 1.5;

  /** How faded in `object` is drawn: 1 with no fade on it, else its colour children's opacity (sources are opaque). */
  function fadeOf(object: Object3D): number {
    const colors: Mesh[] = [];
    object.traverse((child) => {
      if (child instanceof Mesh && child.name === FADE_COLOR_NAME) colors.push(child);
    });
    const [first] = colors;
    if (first === undefined) return 1;
    if (!first.visible) return 0;
    const material: unknown = Array.isArray(first.material) ? first.material[0] : first.material;
    if (!(material instanceof Material)) throw new Error('fade colour child has no material');
    return material.opacity;
  }

  function barOf(sync: EntitySync, entity: Entity): Object3D {
    const bar = sync.healthBarFor(entity);
    if (bar === undefined) throw new Error(`no health bar for ${entity}`);
    return bar;
  }

  function addEnemy(world: World, distance: number): Entity {
    const entity = world.create();
    world.add(entity, Position, { x: 0, y: 0 });
    world.add(entity, PreviousPosition, { x: 0, y: 0 });
    world.add(entity, Facing, { angle: 0 });
    world.add(entity, PathProgress, { lane: 0, distance });
    world.add(entity, Speed, { tilesPerSecond: SPEED });
    world.add(entity, Health, { current: 10, max: 10 });
    world.add(entity, Renderable, { assetId: 'enemy.grunt' });
    return entity;
  }

  it('is 0 at spawn, in proportion to the drawn distance part-way, and 1 at and past SPAWN_FADE_TILES', () => {
    const speed = { tilesPerSecond: SPEED };
    expect(spawnFade({ lane: 0, distance: 0 }, speed, 1)).toBe(0);
    // Spawned this tick: hasn't moved, so still 0 whatever alpha.
    expect(spawnFade({ lane: 0, distance: 0 }, speed, 0.5)).toBe(0);
    expect(spawnFade({ lane: 0, distance: SPAWN_FADE_TILES / 2 }, speed, 1)).toBeCloseTo(0.5);
    expect(spawnFade({ lane: 0, distance: SPAWN_FADE_TILES / 2 }, speed, 0)).toBeCloseTo(0.5 - (SPEED * DT) / SPAWN_FADE_TILES);
    expect(spawnFade({ lane: 0, distance: SPAWN_FADE_TILES }, speed, 1)).toBe(1);
    expect(spawnFade({ lane: 0, distance: SPAWN_FADE_TILES + 5 }, speed, 0)).toBe(1);
  });

  it('fades a new enemy and its bar in over SPAWN_FADE_TILES of game time, then leaves them as built', () => {
    const world = createWorld({ seed: 1 });
    const enemy = addEnemy(world, 0);
    const sync = new EntitySync(new Group());
    const faults: string[] = [];
    const fadeTicks = Math.ceil(SPAWN_FADE_TILES / (SPEED * DT)) + 1;
    for (let tick = 0; tick <= fadeTicks + 5; tick++) {
      if (tick > 0) step(world);
      for (const alpha of [0, 0.25, 0.5, 0.75, 1]) {
        sync.update(world, alpha);
        // Game time drawn, in seconds; the enemy stands still on its spawn tick.
        const seconds = Math.max(0, tick - 1 + alpha) * DT;
        const expected = Math.min(1, (SPEED * seconds) / SPAWN_FADE_TILES);
        for (const [name, object] of [['model', objectOf(sync, enemy)], ['bar', barOf(sync, enemy)]] as const) {
          const actual = fadeOf(object);
          if (!(Math.abs(actual - expected) < 1e-9)) {
            faults.push(`tick ${tick}, alpha ${alpha}, ${name}: ${actual}, expected ${expected}`);
          }
        }
      }
    }
    expect(faults).toEqual([]);

    // Fully in: the same shadow flags, materials and children as a model and bar that never faded.
    const model = objectOf(sync, enemy);
    const shadows = (object: Object3D): boolean[] => {
      const flags: boolean[] = [];
      object.traverse((child) => flags.push(child.castShadow));
      return flags;
    };
    expect(shadows(model)).toEqual(shadows(createGrunt()));
    for (const object of [model, barOf(sync, enemy)]) {
      expect(object.getObjectByName(FADE_COLOR_NAME)).toBeUndefined();
      object.traverse((child) => {
        if (child instanceof Mesh && child.material instanceof Material) expect(child.material.name).not.toMatch(/#fade$/);
      });
    }
  });

  it('holds while paused, and reaches the same amount in half and a quarter of the frames at ×2 and ×4', () => {
    // At ×N the fixed-step driver runs N ticks a frame.
    const fadeAfter = (ticksPerFrame: number, frames: number): number => {
      const world = createWorld({ seed: 1 });
      const enemy = addEnemy(world, 0);
      const sync = new EntitySync(new Group());
      for (let frame = 0; frame < frames; frame++) {
        for (let i = 0; i < ticksPerFrame; i++) step(world);
        sync.update(world, 0.5);
      }
      return fadeOf(objectOf(sync, enemy));
    };
    const atOne = fadeAfter(1, 16);
    expect(atOne).toBeGreaterThan(0);
    expect(atOne).toBeLessThan(1);
    expect(fadeAfter(2, 8)).toBeCloseTo(atOne, 9);
    expect(fadeAfter(4, 4)).toBeCloseTo(atOne, 9);

    const world = createWorld({ seed: 1 });
    const enemy = addEnemy(world, 0);
    const sync = new EntitySync(new Group());
    for (let i = 0; i < 10; i++) step(world);
    enqueueCommand(world, { type: 'togglePause' });
    step(world);
    sync.update(world, 0.5);
    const held = fadeOf(objectOf(sync, enemy));
    expect(held).toBeGreaterThan(0);
    expect(held).toBeLessThan(1);
    for (let i = 0; i < 10; i++) {
      step(world);
      sync.update(world, 0.5);
      expect(fadeOf(objectOf(sync, enemy))).toBe(held);
      expect(fadeOf(barOf(sync, enemy))).toBe(held);
    }
  });

  it('draws an enemy placed further along the path fully in from its first frame', () => {
    const world = createWorld({ seed: 1 });
    const enemy = addEnemy(world, 4);
    const sync = new EntitySync(new Group());
    sync.update(world, 0);
    for (const object of [objectOf(sync, enemy), barOf(sync, enemy)]) {
      expect(object.getObjectByName(FADE_COLOR_NAME)).toBeUndefined();
    }
  });
});

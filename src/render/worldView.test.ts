import { InstancedMesh, Matrix4, Mesh, MeshBasicMaterial, type Object3D, PlaneGeometry, Scene, Vector3 } from 'three';
import { describe, expect, it, vi } from 'vitest';
import { createFixedStepDriver } from '../driver.ts';
import {
  DT,
  Enemy,
  Health,
  Position,
  PreviousPosition,
  Renderable,
  Selectable,
  createWorld,
  enqueueCommand,
  selectBuildSites,
  selectClock,
  selectEvents,
  selectHud,
  selectMap,
  selectRegions,
  selectVolcano,
  setupGame,
  step,
  type Entity,
  type GameEvent,
  type Point,
  type World,
} from '../sim/index.ts';
import { createDeath } from './effects/death.ts';
import { GOLD_TEXT_SECONDS } from './effects/goldText.ts';
import { createHit } from './effects/hit.ts';
import type { Effects, EffectsFrame } from './effects/index.ts';
import { missSeconds } from './effects/miss.ts';
import { HEALTH_BAR_ID, type EnemyArt } from './enemies.ts';
import { createModel, FOG_LOOK, healthBarFill, INSTANCE_FADE, type InstancedPart } from './models/index.ts';
import { VolcanoMaterial } from './models/volcano.ts';
import { FOG_HIDE, REVEAL_TICKS } from './fog.ts';
import { FADE_COLOR_NAME } from './models/fade.ts';
import { WorldView, type RenderFrame } from './worldView.ts';

interface RecordingEffects extends Effects {
  readonly log: string[];
  readonly handled: GameEvent[];
  /** Seconds passed to each `update`, in order. */
  readonly updates: number[];
  /** The frame passed to each `handle`, in order. */
  readonly frames: EffectsFrame[];
}

function recordingEffects(): RecordingEffects {
  const log: string[] = [];
  const handled: GameEvent[] = [];
  const updates: number[] = [];
  const frames: EffectsFrame[] = [];
  return {
    log,
    handled,
    updates,
    frames,
    handle(events, frame) {
      log.push('handle');
      handled.push(...events);
      frames.push(frame);
    },
    update(seconds) {
      log.push('update');
      updates.push(seconds);
    },
    clear() {
      log.push('clear');
    },
  };
}

function worldWithEnemies(count: number): { world: World; first: Entity } {
  const world = createWorld({ seed: 1 });
  const entities: Entity[] = [];
  for (let i = 0; i < count; i++) {
    const entity = world.create();
    world.add(entity, Position, { x: i, y: 0 });
    world.add(entity, Renderable, { assetId: 'test.view' });
    entities.push(entity);
  }
  const [first] = entities;
  if (first === undefined) throw new Error('need at least one enemy');
  return { world, first };
}

const NO_OVERLAY = { hovered: null, ghost: null, placing: null } as const;
const VIEW = { center: { x: 0, y: 0 }, zoom: 1 } as const;
const frame = (events: readonly GameEvent[] = []): RenderFrame => ({ alpha: 0, events, overlay: NO_OVERLAY, view: VIEW, realTime: 0 });

/**
 * A new world whose map view has its crater at `crater`, or none. Render reads the map only through `selectMap`, cached
 * per world's `GameMap`, so the edit reaches only this world. Consistent only for `crater`: `buildable` and the sim's
 * `GameMap.crater` keep the old one.
 */
function worldWithCrater(crater: Point | null): World {
  const world = createWorld({ seed: 1 });
  Object.assign(selectMap(world), { crater });
  return world;
}

/** An object's tree as plain values, to compare an effect with one started and run by hand. */
function pose(object: Object3D | undefined): unknown[] {
  const found: unknown[] = [];
  object?.traverse((child) => {
    found.push(child.name, child.visible, ...child.position.toArray(), ...child.quaternion.toArray(), ...child.scale.toArray());
    if (child instanceof Mesh && child.material instanceof MeshBasicMaterial) found.push(child.material.opacity);
  });
  return found;
}

const sum = (values: readonly number[]): number => values.reduce((total, value) => total + value, 0);

/** A set-up game at `speed`, driven frame by frame like main.ts does, rendered into `view`. */
function playedGame(view: WorldView, speed = 1): { world: World; play: (frames: number) => void } {
  const world = createWorld({ seed: 1 });
  setupGame(world);
  if (speed !== 1) {
    enqueueCommand(world, { type: 'setSpeed', speed });
    step(world);
  }
  const driver = createFixedStepDriver(world);
  const play = (frames: number): void => {
    for (let i = 0; i < frames; i++) view.update(world, { ...driver.frame(1 / 60), overlay: NO_OVERLAY, view: VIEW, realTime: 0 });
  };
  return { world, play };
}

describe('WorldView', () => {
  it('drops every object and the terrain of the old world when a new world is rendered', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {}); // placeholder warning for the test asset
    const scene = new Scene();
    const view = new WorldView(scene, recordingEffects());

    const old = worldWithEnemies(3);
    view.update(old.world, frame());
    expect(view.sync.size).toBe(3);
    const oldObject = view.sync.objectFor(old.first);
    if (oldObject === undefined) throw new Error('no object for entity');

    // Same entity ids as before, so only the world change can tell the objects are stale.
    const next = worldWithEnemies(1);
    expect(next.first).toBe(old.first);
    view.update(next.world, frame());

    expect(view.sync.size).toBe(1);
    expect(view.sync.objectFor(next.first)).not.toBe(oldObject);
    expect(oldObject.parent).toBeNull();
    const terrains = scene.children.filter((child) => child.name === 'terrain');
    expect(terrains).toHaveLength(1);
    expect(terrains[0]?.children).toHaveLength(selectMap(next.world).regions.length);
    expect(scene.children.filter((child) => child.name === 'volcano')).toHaveLength(1);
    expect(scene.children.filter((child) => child.name === 'fog')).toHaveLength(1);
    expect(scene.children.filter((child) => child.name === 'fogDots')).toHaveLength(1);
    expect(scene.children).toHaveLength(1 + 1 + 1 + 1 + 1); // the fog, its dots, the terrain, the volcano and one enemy
  });

  it('stands one volcano on the crater and shows the meter’s fill on it each frame', () => {
    const scene = new Scene();
    const view = new WorldView(scene, recordingEffects());
    // ×4, so the first leak (in wave 2) comes within a few hundred frames.
    const { world, play } = playedGame(view, 4);
    play(1);
    const volcanoes = scene.children.filter((child) => child.name === 'volcano');
    expect(volcanoes).toHaveLength(1);
    const [volcano] = volcanoes;
    if (!(volcano instanceof Mesh) || !(volcano.material instanceof VolcanoMaterial)) throw new Error('the volcano is not volcano.crater');
    const crater = selectMap(world).crater;
    // Scene x is the map's x, scene z its y (coords.ts).
    expect([volcano.position.x, volcano.position.y, volcano.position.z]).toEqual([crater?.x, 0, crater?.y]);

    expect(volcano.material.fill).toBe(0);
    for (let frames = 0; selectVolcano(world).fill === 0 && frames < 2_000; frames++) play(1);
    const { fill, threshold } = selectVolcano(world);
    expect(fill).toBeGreaterThan(0);
    expect(volcano.material.fill).toBe(fill / threshold);

    // A new world moves the same volcano rather than building one, so no `VolcanoMaterial` is left behind undisposed.
    const next = createWorld({ seed: 1 });
    view.update(next, frame());
    const inScene = scene.children.filter((child) => child.name === 'volcano');
    expect(inScene).toHaveLength(1);
    expect(inScene[0]).toBe(volcano);
    const nextCrater = selectMap(next).crater;
    expect([volcano.position.x, volcano.position.y, volcano.position.z]).toEqual([nextCrater?.x, 0, nextCrater?.y]);
    expect(volcano.material.fill).toBe(0);
  });

  it('moves the volcano to a crater elsewhere, and takes it out on a map without one until a crater comes back', () => {
    const scene = new Scene();
    const view = new WorldView(scene, recordingEffects());
    const { world, play } = playedGame(view, 4);
    for (let frames = 0; selectVolcano(world).fill === 0 && frames < 2_000; frames++) play(1);
    const [volcano] = scene.children.filter((child) => child.name === 'volcano');
    if (!(volcano instanceof Mesh) || !(volcano.material instanceof VolcanoMaterial)) throw new Error('the volcano is not volcano.crater');
    const shown = volcano.material.fill;
    expect(shown).toBeGreaterThan(0);

    // The crater-less world's meter is empty, so a fill update while the volcano is out would show as 0.
    view.update(worldWithCrater(null), frame());
    expect(scene.children.filter((child) => child.name === 'volcano')).toHaveLength(0);
    expect(volcano.material.fill).toBe(shown);

    view.update(createWorld({ seed: 1 }), frame());
    const back = scene.children.filter((child) => child.name === 'volcano');
    expect(back).toHaveLength(1);
    expect(back[0]).toBe(volcano);
    expect(volcano.material.fill).toBe(0);

    const crater = selectMap(world).crater;
    if (crater === null) throw new Error('seed-1 map has no crater');
    const moved = { x: crater.x + 7, y: crater.y - 5 };
    view.update(worldWithCrater(moved), frame());
    expect([volcano.position.x, volcano.position.y, volcano.position.z]).toEqual([moved.x, 0, moved.y]);
  });

  it('passes each frame to effects, and clears them when the world changes', () => {
    const effects = recordingEffects();
    const view = new WorldView(new Scene(), effects);
    const world = createWorld({ seed: 1 });
    const { crater } = selectMap(world);
    if (crater === null) throw new Error('no crater');
    const leaked: GameEvent = { type: 'enemyLeaked', entity: 3, ...crater, assetId: 'enemy.grunt', fill: 1, tick: 9 };

    view.update(world, frame([leaked]));
    view.update(world, frame());
    view.update(createWorld({ seed: 1 }), frame());

    expect(effects.handled).toEqual([leaked]);
    expect(effects.log).toEqual(['clear', 'handle', 'update', 'handle', 'update', 'clear', 'handle', 'update']);
  });

  it('tells effects the map’s crater and the frame’s game time, tick + alpha', () => {
    const effects = recordingEffects();
    const view = new WorldView(new Scene(), effects);
    const world = createWorld({ seed: 1 });
    setupGame(world);
    for (let i = 0; i < 7; i++) step(world);
    const tick = selectClock(world).tick;
    const crater = selectMap(world).crater;
    expect(crater).not.toBeNull();

    view.update(world, { ...frame(), alpha: 0.25 });
    step(world);
    view.update(world, { ...frame(), alpha: 0.75 });
    const moved = { x: 3, y: 4 };
    view.update(worldWithCrater(moved), { ...frame(), alpha: 0.5 });
    view.update(worldWithCrater(null), frame());

    expect(effects.frames).toEqual([
      { crater, gameTicks: tick + 0.25 },
      { crater, gameTicks: tick + 1.75 },
      { crater: moved, gameTicks: 0.5 },
      { crater: null, gameTicks: 0 },
    ]);
  });

  it('advances effects by game time, and not at all while paused', () => {
    const effects = recordingEffects();
    const view = new WorldView(new Scene(), effects);
    const { world, play } = playedGame(view);

    play(30);
    // The first frame of a world is the baseline; every later one moves on by one tick at ×1.
    expect(effects.updates[0]).toBe(0);
    for (const seconds of effects.updates.slice(1)) expect(seconds).toBeCloseTo(DT);

    enqueueCommand(world, { type: 'togglePause' });
    play(1); // the pausing step still runs its tick
    effects.updates.length = 0;
    play(20);
    expect(effects.updates).toEqual(Array.from({ length: 20 }, () => 0));

    enqueueCommand(world, { type: 'togglePause' });
    play(10);
    expect(effects.updates.at(-1)).toBeGreaterThan(0);
  });

  it('advances effects 4× as far at ×4 as at ×1 over the same frames', () => {
    const atSpeed = (speed: number): number => {
      const effects = recordingEffects();
      playedGame(new WorldView(new Scene(), effects), speed).play(60);
      return sum(effects.updates);
    };

    const normal = atSpeed(1);
    expect(normal).toBeGreaterThan(0.9);
    expect(atSpeed(4)).toBeCloseTo(4 * normal);
  });

  it('advances effects by 0 on the first frame after a restart', () => {
    const effects = recordingEffects();
    const view = new WorldView(new Scene(), effects);
    playedGame(view).play(30);

    // A new world further on than the old one, and then one behind it: neither is a step in time.
    const ahead = playedGame(new WorldView(new Scene(), recordingEffects()), 4);
    ahead.play(30);
    effects.updates.length = 0;
    view.update(ahead.world, { alpha: 0.5, events: [], overlay: NO_OVERLAY, view: VIEW, realTime: 0 });
    view.update(createWorld({ seed: 1 }), { alpha: 0.5, events: [], overlay: NO_OVERLAY, view: VIEW, realTime: 0 });

    expect(effects.updates).toEqual([0, 0]);
  });
});

describe('WorldView enemy instances', () => {
  /** `enemy.grunt` and the bar registered as instanced parts of test geometry. */
  function art(): EnemyArt {
    const grunt = createModel('enemy.grunt');
    if (!(grunt instanceof Mesh)) throw new Error('enemy.grunt is not one mesh');
    const part = (name: string, geometry = new PlaneGeometry(0.5, 0.1)): InstancedPart => ({
      name,
      geometry,
      material: new MeshBasicMaterial(),
      castShadow: false,
      receiveShadow: false,
    });
    const parts = new Map([
      ['enemy.grunt', [part('body', grunt.geometry)]],
      [HEALTH_BAR_ID, [part('backing'), part('fill')]],
    ]);
    return {
      isInstanced: (assetId) => parts.has(assetId),
      instanced: (assetId) => parts.get(assetId) ?? [],
      createModel,
      healthBarFill,
    };
  }

  function game(): { view: WorldView; world: World; enemy: Entity; scene: Scene } {
    const world = createWorld({ seed: 1 });
    const map = selectMap(world);
    const start = map.regions[map.start] ?? { x: 0, y: 0 };
    const enemy = world.create();
    world.add(enemy, Enemy, { type: 'grunt' });
    // In the start region: anywhere else is in the fog, where `select` ignores it (#455).
    world.add(enemy, Position, { x: start.x + 2, y: start.y + 2 });
    world.add(enemy, Health, { current: 5, max: 10 });
    world.add(enemy, Renderable, { assetId: 'enemy.grunt' });
    world.add(enemy, Selectable, {});
    const scene = new Scene();
    return { view: new WorldView(scene, recordingEffects(), art()), world, enemy, scene };
  }

  /** The fade drawn for the grunt instance standing at `(x, y)`, or undefined if no instance stands there. */
  function instanceFade(scene: Scene, x: number, y: number): number | undefined {
    const body = scene.children.find((child): child is InstancedMesh => child instanceof InstancedMesh && child.name === 'body');
    if (body === undefined) return undefined;
    const matrix = new Matrix4();
    const at = new Vector3();
    for (let slot = 0; slot < body.count; slot++) {
      at.setFromMatrixPosition((body.getMatrixAt(slot, matrix), matrix));
      if (Math.abs(at.x - x) < 1e-6 && Math.abs(at.z - y) < 1e-6) return body.geometry.getAttribute(INSTANCE_FADE).getX(slot);
    }
    return undefined;
  }

  const withOverlay = (overlay: RenderFrame['overlay']): RenderFrame => ({ ...frame(), overlay });

  it('draws a hovered or selected enemy as its own object, and any other as an instance', () => {
    const { view, world, enemy } = game();
    view.update(world, frame());
    expect([view.sync.objectFor(enemy), view.instances.has(enemy)]).toEqual([undefined, true]);

    view.update(world, withOverlay({ hovered: enemy, ghost: null, placing: null }));
    expect(view.sync.objectFor(enemy)).toBeDefined();
    expect(view.instances.has(enemy)).toBe(false);

    enqueueCommand(world, { type: 'select', entity: enemy });
    step(world);
    view.update(world, frame());
    expect(view.sync.objectFor(enemy)).toBeDefined();
    expect(view.instances.has(enemy)).toBe(false);
  });

  it('keeps a hovered or selected enemy instanced while placing, which shows no look', () => {
    const { view, world, enemy } = game();
    enqueueCommand(world, { type: 'select', entity: enemy });
    step(world);
    view.update(world, withOverlay({ hovered: enemy, ghost: { tile: { x: 5, y: 5 }, valid: true }, placing: 'tower' }));
    expect([view.sync.objectFor(enemy), view.instances.has(enemy)]).toEqual([undefined, true]);
  });

  it('gives an enemy in the fog no slot and no bar, and fades it in with the fog across the edge, without a pop', () => {
    const { view, world, enemy, scene } = game();
    const start = selectMap(world).regions[selectMap(world).start] ?? never();
    const y = start.y + 2;
    const standAt = (x: number): void => {
      world.add(enemy, Position, { x, y });
      view.update(world, frame());
    };
    // West of the start region is locked: fully fogged right up to the border.
    for (const x of [start.x - 3, start.x - 0.5, start.x - 0.01]) {
      standAt(x);
      expect([view.instances.has(enemy), view.instances.hasBar(enemy)]).toEqual([false, false]);
    }
    // Walking east out of the fog, in steps of a tick's walk at most: never a jump, and drawn exactly when it shows.
    const fades: number[] = [];
    for (let x = start.x; x <= start.x + FOG_LOOK.gradientWidth + 0.25; x += 0.02) {
      standAt(x);
      const fade = instanceFade(scene, x, y) ?? 0;
      expect(view.instances.has(enemy)).toBe(fade > 0);
      expect(view.instances.hasBar(enemy)).toBe(fade > 0);
      fades.push(fade);
    }
    expect(fades[0]).toBe(0);
    expect(fades.at(-1)).toBe(1);
    expect(fades).toEqual([...fades].sort((a, b) => a - b));
    for (let i = 1; i < fades.length; i++) expect((fades[i] ?? 0) - (fades[i - 1] ?? 0)).toBeLessThan(0.15);
    // The first frame it shows, it is all but invisible.
    expect(fades.find((fade) => fade > 0)).toBeLessThan(0.1);
  });

  /** The hidden enemies' dots drawn this frame, in sim ground points: none when their mesh isn't drawn. */
  function dotsIn(scene: Scene): Point[] {
    const mesh = scene.getObjectByName('fog.dots');
    if (!(mesh instanceof InstancedMesh) || !mesh.visible) return [];
    const matrix = new Matrix4();
    const at = new Vector3();
    return Array.from({ length: mesh.count }, (_, slot) => {
      at.setFromMatrixPosition((mesh.getMatrixAt(slot, matrix), matrix));
      return { x: at.x, y: at.z };
    });
  }

  const dotAt = (scene: Scene, x: number, y: number): boolean =>
    dotsIn(scene).some((dot) => Math.abs(dot.x - x) < 1e-4 && Math.abs(dot.y - y) < 1e-4);

  it('draws a dot where a hidden enemy walks and none where a drawn one does, so each is drawn or a dot, never both or neither', () => {
    const { view, world, enemy, scene } = game();
    const start = selectMap(world).regions[selectMap(world).start] ?? never();
    const y = start.y + 2.3;
    let hidden = 0;
    let drawn = 0;
    // Across the fog's edge in steps finer than a tick's walk, so the hand-over is checked where it happens.
    for (let x = start.x - 3; x <= start.x + FOG_LOOK.gradientWidth + 0.25; x += 0.02) {
      world.add(enemy, Position, { x, y });
      view.update(world, frame());
      const dot = dotAt(scene, x, y);
      expect(dot).toBe(!view.instances.has(enemy));
      expect(dotsIn(scene)).toHaveLength(dot ? 1 : 0);
      if (dot) hidden++;
      else drawn++;
    }
    expect([hidden > 0, drawn > 0]).toEqual([true, true]);
    // Hovered, it is drawn as its own object: the same rule.
    const hovered = withOverlay({ hovered: enemy, ghost: null, placing: null });
    for (const x of [start.x - 1, start.x + 1]) {
      world.add(enemy, Position, { x, y });
      view.update(world, hovered);
      expect(dotAt(scene, x, y)).toBe(!(view.sync.objectFor(enemy)?.visible ?? false));
    }
  });

  it('moves a hidden enemy’s dot with its drawn position between frames within one tick', () => {
    const { view, world, enemy, scene } = game();
    const start = selectMap(world).regions[selectMap(world).start] ?? never();
    const y = start.y + 2.5;
    world.add(enemy, PreviousPosition, { x: start.x - 3, y });
    world.add(enemy, Position, { x: start.x - 2.9, y });
    const dots = [0, 0.25, 0.5, 0.75].map((alpha) => {
      view.update(world, { ...frame(), alpha });
      return dotsIn(scene);
    });
    expect(dots.map((frameDots) => frameDots.length)).toEqual([1, 1, 1, 1]);
    const xs = dots.map((frameDots) => frameDots[0]?.x ?? never());
    for (const [i, alpha] of [0, 0.25, 0.5, 0.75].entries()) expect(xs[i]).toBeCloseTo(start.x - 3 + 0.1 * alpha, 5);
    for (const frameDots of dots) expect(frameDots[0]?.y).toBeCloseTo(y, 5);
  });

  it('draws one dot per hidden enemy in one instanced mesh, and no mesh at all with none hidden', () => {
    const { view, world, scene } = game();
    const start = selectMap(world).regions[selectMap(world).start] ?? never();
    view.update(world, frame());
    expect(dotsIn(scene)).toEqual([]);
    expect(scene.getObjectByName('fog.dots')?.visible).toBe(false);
    // More than the mesh starts with room for, so it grows and still draws them all in one.
    const hiddenAt = Array.from({ length: 100 }, (_, i) => ({ x: start.x - 2 - (i % 10) * 0.3, y: start.y + 1 + Math.floor(i / 10) }));
    const enemies = hiddenAt.map((point) => {
      const entity = world.create();
      world.add(entity, Enemy, { type: 'grunt' });
      world.add(entity, Position, point);
      world.add(entity, Renderable, { assetId: 'enemy.grunt' });
      return entity;
    });
    view.update(world, frame());
    const meshes: InstancedMesh[] = [];
    scene.getObjectByName('fogDots')?.traverseVisible((child) => {
      if (child instanceof InstancedMesh) meshes.push(child);
    });
    expect(meshes).toHaveLength(1);
    expect(dotsIn(scene)).toHaveLength(hiddenAt.length);
    for (const point of hiddenAt) expect(dotAt(scene, point.x, point.y)).toBe(true);
    for (const entity of enemies) world.destroy(entity);
    view.update(world, frame());
    expect(dotsIn(scene)).toEqual([]);
  });

  it('hides a hovered enemy’s own object and bar in the fog, and fades them in across the edge', () => {
    const { view, world, enemy } = game();
    const start = selectMap(world).regions[selectMap(world).start] ?? never();
    const hovered = withOverlay({ hovered: enemy, ghost: null, placing: null });
    const standAt = (x: number): { visible: boolean; bar: boolean; faded: boolean } => {
      world.add(enemy, Position, { x, y: start.y + 2 });
      view.update(world, hovered);
      const object = view.sync.objectFor(enemy) ?? never();
      return {
        visible: object.visible,
        bar: view.sync.healthBarFor(enemy)?.visible ?? false,
        faded: object.getObjectByName(FADE_COLOR_NAME) !== undefined,
      };
    };
    expect(standAt(start.x - 0.5)).toMatchObject({ visible: false, bar: false });
    expect(standAt(start.x + FOG_LOOK.gradientWidth / 2)).toEqual({ visible: true, bar: true, faded: true });
    expect(standAt(start.x + 2)).toEqual({ visible: true, bar: true, faded: false });
  });

  it('reveals the enemies in a region it unlocks with the region’s fog, over REVEAL_TICKS', () => {
    const scene = new Scene();
    const view = new WorldView(scene, recordingEffects(), art());
    const world = createWorld({ seed: 1 });
    setupGame(world);
    view.update(world, frame());
    const { region, events } = unlockARegion(world);
    const bounds = selectRegions(world)[region] ?? never();
    const centre = { x: bounds.x + bounds.size / 2, y: bounds.y + bounds.size / 2 };
    const enemy = world.create();
    world.add(enemy, Enemy, { type: 'grunt' });
    world.add(enemy, Position, centre);
    world.add(enemy, Health, { current: 5, max: 10 });
    world.add(enemy, Renderable, { assetId: 'enemy.grunt' });
    view.update(world, frame(events));
    expect(view.instances.has(enemy)).toBe(false);
    const fades: number[] = [];
    for (let tick = 0; tick < REVEAL_TICKS; tick++) {
      step(world);
      view.update(world, frame());
      fades.push(instanceFade(scene, centre.x, centre.y) ?? 0);
    }
    expect(fades).toEqual([...fades].sort((a, b) => a - b));
    // Hidden until the fog over it thins past FOG_HIDE, half way when the fog is, and fully in when it clears.
    expect(fades[0]).toBe(0);
    expect(fades[REVEAL_TICKS / 2 - 1]).toBeCloseTo(1 - 0.5 / FOG_HIDE, 1);
    expect(fades.at(-1)).toBe(1);
  });

  it('hops a leaked enemy toward the map’s crater, and drops the hop for a new world (Restart)', () => {
    const { view, world } = game();
    const crater = selectMap(world).crater;
    if (crater === null) throw new Error('the first map has a crater');
    const gone = 9999;
    const leak: GameEvent = { type: 'enemyLeaked', entity: gone, x: crater.x - 2, y: crater.y, assetId: 'enemy.grunt', fill: 1, tick: 0 };
    view.update(world, frame([leak]));
    expect(view.instances.has(gone)).toBe(true);

    const { world: next } = game();
    view.update(next, frame());
    expect(view.instances.has(gone)).toBe(false);
  });
});

describe('WorldView site markers', () => {
  it('marks the free deposits while the overlay says a mine is being placed, and drops them for a new world', () => {
    const world = createWorld({ seed: 1 });
    setupGame(world);
    const view = new WorldView(new Scene(), recordingEffects());
    const placing = (kind: 'mine' | 'tower' | null): RenderFrame => ({ ...frame(), overlay: { ...NO_OVERLAY, placing: kind } });
    const sites = selectBuildSites(world, 'mine');
    expect(sites).not.toEqual([]);

    view.update(world, placing('mine'));
    expect(view.siteMarkers.tiles()).toEqual(sites);
    view.update(world, placing('tower'));
    expect(view.siteMarkers.tiles()).toEqual([]);

    view.update(world, placing('mine'));
    view.update(createWorld({ seed: 1 }), frame());
    expect(view.siteMarkers.tiles()).toEqual([]);
  });
});

/** Ten minutes of game ticks: far more than the starting tower needs to earn one unlock's gold. */
const EARN_TICKS = 60 * 60 * 10;

/** Plays `world` until it can afford a region next to the start, unlocks it, and returns it with that step's events. */
function unlockARegion(world: World): { region: number; events: GameEvent[] } {
  const region = selectRegions(world).findIndex((candidate) => candidate.unlockable);
  const cost = selectRegions(world)[region]?.cost.gold ?? Number.POSITIVE_INFINITY;
  for (let ticks = 0; selectHud(world).gold < cost; ticks++) {
    if (ticks > EARN_TICKS) throw new Error(`no ${cost} gold for an unlock in ${EARN_TICKS} ticks`);
    step(world);
  }
  enqueueCommand(world, { type: 'unlockRegion', region });
  step(world);
  const events = [...selectEvents(world)];
  if (!events.some((event) => event.type === 'regionUnlocked')) throw new Error(`region ${region} didn't unlock`);
  return { region, events };
}

describe('WorldView fog', () => {
  const chunks = (scene: Scene): boolean[] =>
    scene.getObjectByName('terrain')?.children.map((chunk) => chunk.visible) ?? [];
  const fogMeshes = (scene: Scene): string[] => scene.getObjectByName('fog')?.children.map((mesh) => mesh.name) ?? [];

  it('draws no terrain on locked ground, at any height, and lays the fog over each locked region instead', () => {
    const scene = new Scene();
    const world = createWorld({ seed: 1 });
    new WorldView(scene, recordingEffects()).update(world, frame());
    const { start, regions } = selectMap(world);
    expect(chunks(scene)).toEqual(regions.map((_, index) => index === start));
    expect(fogMeshes(scene)).toEqual(regions.flatMap((_, index) => (index === start ? [] : [`fog.region.${index}`])));
  });

  it('shows a region’s terrain as soon as it unlocks, fades its fog out and its props in over REVEAL_TICKS', () => {
    const scene = new Scene();
    const view = new WorldView(scene, recordingEffects());
    const world = createWorld({ seed: 1 });
    setupGame(world);
    view.update(world, frame());
    const { region, events } = unlockARegion(world);
    view.update(world, frame(events));
    expect(chunks(scene)[region]).toBe(true);
    expect(fogMeshes(scene)).toContain(`fog.region.${region}`);
    // Props stand above the ground fog, so they fade in with it rather than pop.
    const chunk = scene.getObjectByName(`terrain.region.${region}`) ?? never();
    const fading = (): number => chunk.children.filter((part) => part.getObjectByName(FADE_COLOR_NAME) !== undefined).length;
    expect(fading()).toBe(chunk.children.length - 1);
    const unlockedAt = events.find((event) => event.type === 'regionUnlocked')?.tick ?? 0;
    while (selectClock(world).tick < unlockedAt + REVEAL_TICKS - 1) step(world);
    view.update(world, frame());
    expect(fogMeshes(scene)).toContain(`fog.region.${region}`);
    step(world);
    view.update(world, frame());
    expect(fogMeshes(scene)).not.toContain(`fog.region.${region}`);
    expect(chunks(scene)[region]).toBe(true);
    expect(fading()).toBe(0);

    // A new world locks it again, with no fade left over.
    const next = createWorld({ seed: 1 });
    view.update(next, frame());
    expect(chunks(scene)[region]).toBe(false);
    expect(fogMeshes(scene)).toContain(`fog.region.${region}`);
  });

  /** Mirrors the effect seed in `handle` (`effects/index.ts`): a change there should fail here by name, not as a pose mismatch. */
  const seed = (entity: number, tick: number): number => entity * 31 + tick;

  it('starts no effect for a stepped batch past every effect’s life, and the last ticks’ effects at their own ages', () => {
    const scene = new Scene();
    const view = new WorldView(scene);
    const world = createWorld({ seed: 1 });
    for (let i = 0; i < 600; i++) step(world);
    const now = selectClock(world).tick;
    const { regions, start } = selectMap(world);
    const home = regions[start];
    if (home === undefined) throw new Error('no start region');
    const at = { x: home.x + 1, y: home.y + 1 };
    const old = now - 100;
    // The gold text lives longest of the event-started effects; a miss's life grows as its bolt slows.
    expect(Math.max(GOLD_TEXT_SECONDS, missSeconds(8)) / DT).toBeLessThan(now - old);
    const stale: GameEvent[] = [
      { type: 'enemyHit', entity: 1, ...at, height: 0.5, assetId: 'enemy.grunt', damage: 3, armourDamage: 0, corroded: false, tick: old },
      { type: 'enemyKilled', entity: 1, ...at, bounty: 5, tick: old },
      { type: 'resourceProduced', entity: 5, resource: 'gold', amount: 3, ...at, tick: old },
      { type: 'projectileMissed', entity: 6, ...at, heading: 0, speed: 8, tick: old },
      { type: 'towerLanded', entity: 3, ...at, tick: old },
      { type: 'towerFired', entity: 3, ...at, angle: 0, pitch: 0, tick: old },
    ];
    const recent: GameEvent[] = [
      { type: 'enemyKilled', entity: 2, ...at, bounty: 5, tick: now - 3 },
      { type: 'enemyHit', entity: 2, ...at, height: 0.5, assetId: '', damage: 3, armourDamage: 0, corroded: false, tick: now - 2 },
    ];

    view.update(world, frame([...stale, ...recent]));

    const effectNames = scene.children.map((child) => child.name).filter((name) => name.startsWith('effect.'));
    expect(effectNames.sort()).toEqual(['effect.damageText', 'effect.death', 'effect.goldText', 'effect.hit']);
    const death = createDeath();
    death.start(at.x, at.y, seed(2, now - 3));
    death.update(3 * DT);
    const hit = createHit();
    hit.start(at.x, at.y, seed(2, now - 2));
    hit.lift(0.5);
    hit.update(2 * DT);
    expect(pose(scene.getObjectByName('effect.death'))).toEqual(pose(death.object));
    expect(pose(scene.getObjectByName('effect.hit'))).toEqual(pose(hit.object));
  });

  it('plays no effect for what happens on locked ground, and every other as before', () => {
    const effects = recordingEffects();
    const view = new WorldView(new Scene(), effects);
    const world = createWorld({ seed: 1 });
    const { regions, start } = selectMap(world);
    const home = regions[start];
    if (home === undefined) throw new Error('no start region');
    const inSight = { x: home.x + 1, y: home.y + 1 };
    const locked = { x: home.x - 1, y: home.y + 1 };
    const events: GameEvent[] = [
      { type: 'enemyHit', entity: 1, ...locked, height: 0.5, assetId: 'enemy.grunt', damage: 3, armourDamage: 0, corroded: false, tick: 1 },
      { type: 'enemyHit', entity: 2, ...inSight, height: 0.5, assetId: 'enemy.grunt', damage: 3, armourDamage: 0, corroded: false, tick: 1 },
      { type: 'enemyKilled', entity: 1, ...locked, bounty: 5, tick: 1 },
      { type: 'projectileMissed', entity: 4, ...locked, heading: 0, speed: 8, tick: 1 },
      { type: 'waveStarted', wave: 1, size: 3, tick: 1 },
    ];
    view.update(world, frame(events));
    expect(effects.handled).toEqual([events[1], events[4]]);
  });

  it('hides an entity object on locked ground and shows it out of the fog', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {}); // placeholder warning for the test asset
    const world = createWorld({ seed: 1 });
    const { regions, start } = selectMap(world);
    const home = regions[start];
    if (home === undefined) throw new Error('no start region');
    const place = (x: number, y: number): Entity => {
      const entity = world.create();
      world.add(entity, Position, { x, y });
      world.add(entity, Renderable, { assetId: 'test.view' });
      return entity;
    };
    const inSight = place(home.x + 1, home.y + 1);
    const locked = place(home.x - 1, home.y + 1);
    const view = new WorldView(new Scene(), recordingEffects());
    view.update(world, frame());
    expect(view.sync.objectFor(inSight)?.visible).toBe(true);
    expect(view.sync.objectFor(locked)?.visible).toBe(false);
  });
});

describe('WorldView region highlight', () => {
  const highlights = (scene: Scene): Mesh[] =>
    scene.children.filter((child): child is Mesh => child instanceof Mesh && child.name === 'regionHighlight');
  /** The ground square the one highlight covers, in sim tiles. */
  const outlined = (scene: Scene): { x: number; y: number; size: number } => {
    const [mesh, ...rest] = highlights(scene);
    expect(rest).toEqual([]);
    mesh?.geometry.computeBoundingBox();
    const box = mesh?.geometry.boundingBox ?? never();
    expect(box.max.z - box.min.z).toBe(box.max.x - box.min.x);
    return { x: box.min.x, y: box.min.z, size: box.max.x - box.min.x };
  };
  const offering = (region: number | null): RenderFrame => ({ ...frame(), overlay: { ...NO_OVERLAY, region } });
  const bounds = (world: World, index: number): { x: number; y: number; size: number } => {
    const { x, y, size } = selectMap(world).regions[index] ?? never();
    return { x, y, size };
  };

  it('outlines the region the panel offers, follows the panel to another and is gone when it closes', () => {
    const scene = new Scene();
    const view = new WorldView(scene, recordingEffects());
    const world = createWorld({ seed: 1 });
    setupGame(world);
    const [first, second] = selectRegions(world).flatMap((region, index) => (region.unlocked ? [] : [index]));
    if (first === undefined || second === undefined) throw new Error('need two locked regions');

    view.update(world, frame());
    expect(highlights(scene)).toEqual([]);

    view.update(world, offering(first));
    expect(outlined(scene)).toEqual(bounds(world, first));

    view.update(world, offering(second));
    expect(outlined(scene)).toEqual(bounds(world, second));

    view.update(world, offering(null));
    expect(highlights(scene)).toEqual([]);
    view.update(world, frame());
    expect(highlights(scene)).toEqual([]);
  });

  it('is gone once the offered region unlocks, even while the panel still names it, and never on unlocked ground', () => {
    const scene = new Scene();
    const view = new WorldView(scene, recordingEffects());
    const world = createWorld({ seed: 1 });
    setupGame(world);
    const region = selectRegions(world).findIndex((candidate) => candidate.unlockable);
    view.update(world, offering(region));
    expect(highlights(scene)).toHaveLength(1);

    // main.ts draws before the panel reads the unlock and closes, so render still gets the region for that frame.
    const { region: unlocked, events } = unlockARegion(world);
    expect(unlocked).toBe(region);
    view.update(world, { ...offering(region), events });
    expect(highlights(scene)).toEqual([]);

    view.update(world, offering(selectMap(world).start));
    expect(highlights(scene)).toEqual([]);
  });
});

function never(): never {
  throw new Error('missing test fixture');
}

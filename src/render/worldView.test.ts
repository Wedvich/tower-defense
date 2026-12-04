import { Mesh, MeshBasicMaterial, PlaneGeometry, Scene } from 'three';
import { describe, expect, it, vi } from 'vitest';
import { createFixedStepDriver } from '../driver.ts';
import {
  DT,
  Enemy,
  Health,
  Position,
  Renderable,
  Selectable,
  createWorld,
  enqueueCommand,
  selectBuildSites,
  selectClock,
  selectMap,
  selectVolcano,
  setupGame,
  step,
  type Entity,
  type GameEvent,
  type Point,
  type World,
} from '../sim/index.ts';
import type { Effects } from './effects/index.ts';
import { HEALTH_BAR_ID, type EnemyArt } from './enemies.ts';
import { createModel, healthBarFill, type InstancedPart } from './models/index.ts';
import { VolcanoMaterial } from './models/volcano.ts';
import { WorldView, type RenderFrame } from './worldView.ts';

interface RecordingEffects extends Effects {
  readonly log: string[];
  readonly handled: GameEvent[];
  /** Seconds passed to each `update`, in order. */
  readonly updates: number[];
  /** The frame passed to each `handle`, in order. */
  readonly frames: Parameters<Effects['handle']>[1][];
}

function recordingEffects(): RecordingEffects {
  const log: string[] = [];
  const handled: GameEvent[] = [];
  const updates: number[] = [];
  const frames: Parameters<Effects['handle']>[1][] = [];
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
    expect(scene.children).toHaveLength(1 + 1 + 1); // the terrain, the volcano and one enemy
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
    const leaked: GameEvent = { type: 'enemyLeaked', entity: 3, x: 0, y: 0, assetId: 'enemy.grunt', fill: 1, tick: 9 };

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

  function game(): { view: WorldView; world: World; enemy: Entity } {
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
    return { view: new WorldView(new Scene(), recordingEffects(), art()), world, enemy };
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

import {
  BufferAttribute,
  BufferGeometry,
  Color,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshDepthMaterial,
  PlaneGeometry,
  Quaternion,
  Raycaster,
  Scene,
  Vector2,
  Vector3,
  type Object3D,
} from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  Enemy,
  Facing,
  Health,
  PathProgress,
  Position,
  PreviousPosition,
  Renderable,
  Selectable,
  Speed,
  Tower,
  createWorld,
  selectClock,
  selectMap,
  setupGame,
  type Entity,
  type GameEvent,
  type World,
} from '../sim/index.ts';
import { CAMERA_ROTATION, createIsoCamera } from './camera.ts';
import { toScene } from './coords.ts';
import { EnemyInstances, HEALTH_BAR_ID, INITIAL_CAPACITY, type EnemyArt, type EnemyPose } from './enemies.ts';
import { HOP_TICKS, hopLift } from './hop.ts';
import { GRUNT_STRIDE, setWalkPhase } from './models/grunt.ts';
import { INSTANCE_FADE, createModel, healthBarFill, instanced, isInstanced, type InstancedPart } from './models/index.ts';
import { pickAt, projectTo } from './pick.ts';
import { SPAWN_FADE_TILES, EntitySync, spawnFade } from './sync.ts';

const GRUNT = 'enemy.grunt';

/** The grunt model's own mesh: its geometry carries the walk's morph targets. */
function gruntMesh(): Mesh {
  const model = createModel(GRUNT);
  if (!(model instanceof Mesh)) throw new Error('enemy.grunt is not one mesh');
  return model;
}

interface TestArt {
  readonly art: EnemyArt;
  /** Every geometry and material the parts share, which nothing may dispose. */
  readonly shared: readonly (BufferGeometry | MeshBasicMaterial)[];
  /** Ids `instanced` was asked for, in order. */
  readonly asked: string[];
}

/** Grunt parts on the grunt's real (morphing) geometry and the bar as two planes; `ids` picks which are registered. */
function testArt(ids: readonly string[] = [GRUNT, HEALTH_BAR_ID]): TestArt {
  const material = new MeshBasicMaterial();
  const body: InstancedPart = {
    name: 'body',
    geometry: gruntMesh().geometry,
    material,
    castShadow: true,
    receiveShadow: false,
    depthMaterial: new MeshDepthMaterial(),
  };
  const barMaterial = new MeshBasicMaterial();
  const backing: InstancedPart = {
    name: 'backing',
    geometry: new PlaneGeometry(0.6, 0.1),
    material: barMaterial,
    castShadow: false,
    receiveShadow: false,
  };
  const fill: InstancedPart = { ...backing, name: 'fill', geometry: new PlaneGeometry(1, 0.06).translate(0.5, 0, 0) };
  const all = new Map<string, readonly InstancedPart[]>([
    [GRUNT, [body]],
    [HEALTH_BAR_ID, [backing, fill]],
  ]);
  const registry = new Map([...all].filter(([id]) => ids.includes(id)));
  const asked: string[] = [];
  return {
    art: {
      isInstanced: (assetId) => registry.has(assetId),
      instanced(assetId) {
        asked.push(assetId);
        const parts = registry.get(assetId);
        if (parts === undefined) throw new Error(`asked for unregistered ${assetId}`);
        return parts;
      },
      createModel,
      healthBarFill,
    },
    shared: [body.geometry, backing.geometry, fill.geometry, material, barMaterial],
    asked,
  };
}

function pose(x: number, overrides: Partial<EnemyPose> = {}): EnemyPose {
  return { x, y: 2, lift: 0, yaw: 0.3, walked: 1, fade: 1, health: 1, ...overrides };
}

function meshNamed(parent: Object3D, name: string): InstancedMesh {
  const found = parent.children.find((child): child is InstancedMesh => child instanceof InstancedMesh && child.name === name);
  if (found === undefined) throw new Error(`no instanced mesh ${name}`);
  return found;
}

function fadeVersion(mesh: InstancedMesh): number {
  const fade = mesh.geometry.getAttribute(INSTANCE_FADE);
  if (!(fade instanceof BufferAttribute)) throw new Error(`${mesh.name} has no plain fade attribute`);
  return fade.version;
}

function instancedMeshes(parent: Object3D): InstancedMesh[] {
  return parent.children.filter((child): child is InstancedMesh => child instanceof InstancedMesh);
}

/** The x of each live slot's instance, in slot order. */
function slotXs(mesh: InstancedMesh): number[] {
  const matrix = new Matrix4();
  const position = new Vector3();
  return Array.from({ length: mesh.count }, (_, slot) => position.setFromMatrixPosition(mesh.getMatrixAt(slot, matrix)).x);
}

function slotOfX(mesh: InstancedMesh, x: number): number {
  const slot = slotXs(mesh).findIndex((each) => Math.abs(each - x) < 1e-9);
  if (slot < 0) throw new Error(`no slot at x ${x}`);
  return slot;
}

function frame(instances: EnemyInstances, enemies: ReadonlyMap<Entity, EnemyPose>): void {
  instances.begin();
  for (const [entity, each] of enemies) instances.set(entity, GRUNT, each);
  instances.end();
}

/** Entities 1…n, each at x = its id. */
function enemies(count: number, from = 1): Map<Entity, EnemyPose> {
  return new Map(Array.from({ length: count }, (_, i) => [from + i, pose(from + i)]));
}

/** Instance data is float32, so equal within its precision. */
function expectClose(actual: ArrayLike<number> | undefined, expected: ArrayLike<number> | undefined): void {
  const a = Array.from(actual ?? []);
  const e = Array.from(expected ?? []);
  expect(a).toHaveLength(e.length);
  for (const [i, value] of a.entries()) expect(value).toBeCloseTo(e[i] ?? Number.NaN, 6);
}

function sorted(values: readonly number[]): number[] {
  return [...values].sort((a, b) => a - b);
}

describe('EnemyInstances slots', () => {
  it('packs slots across adds, a removal from the middle and growth past the first capacity', () => {
    const scene = new Group();
    const instances = new EnemyInstances(scene, testArt().art);
    frame(instances, enemies(3));
    const body = meshNamed(scene, 'body');
    expect(sorted(slotXs(body))).toEqual([1, 2, 3]);

    const without2 = enemies(3);
    without2.delete(2);
    frame(instances, without2);
    expect(instances.has(2)).toBe(false);
    expect(meshNamed(scene, 'body').count).toBe(2);
    expect(sorted(slotXs(meshNamed(scene, 'body')))).toEqual([1, 3]);

    const many = enemies(INITIAL_CAPACITY * 2 + 5);
    frame(instances, many);
    const grown = meshNamed(scene, 'body');
    expect(grown).not.toBe(body);
    expect(grown.instanceMatrix.count).toBe(INITIAL_CAPACITY * 4);
    expect(grown.count).toBe(many.size);
    expect(sorted(slotXs(grown))).toEqual([...many.keys()]);
    // One mesh per part: the old ones are gone from the scene.
    expect(instancedMeshes(scene).map(({ name }) => name).sort()).toEqual(['backing', 'body', 'fill']);
    for (const mesh of instancedMeshes(scene)) expect(mesh.count).toBe(many.size);
  });

  it('keeps a slot\'s values when it is swapped into a freed one, and on growth', () => {
    const scene = new Group();
    const instances = new EnemyInstances(scene, testArt().art);
    frame(instances, enemies(3));
    // Only 1 and 3 drawn: 3 is moved into 2's slot after it was written this frame.
    instances.begin();
    instances.set(1, GRUNT, pose(1, { fade: 0.25 }));
    instances.set(3, GRUNT, pose(3, { fade: 0.75 }));
    instances.end();
    const body = meshNamed(scene, 'body');
    expect(body.geometry.getAttribute(INSTANCE_FADE).getX(slotOfX(body, 3))).toBeCloseTo(0.75);

    // Grown mid-frame: slots written before the growth survive it.
    instances.begin();
    instances.set(1, GRUNT, pose(1, { fade: 0.5 }));
    for (const [entity, each] of enemies(INITIAL_CAPACITY + 1, 10)) instances.set(entity, GRUNT, each);
    instances.end();
    const grown = meshNamed(scene, 'body');
    expect(grown.geometry.getAttribute(INSTANCE_FADE).getX(slotOfX(grown, 1))).toBeCloseTo(0.5);
    expect(instances.has(3)).toBe(false);
  });

  it('empties on reset and refills from slot 0', () => {
    const scene = new Group();
    const instances = new EnemyInstances(scene, testArt().art);
    frame(instances, enemies(5));
    instances.reset();
    for (const mesh of instancedMeshes(scene)) expect(mesh.count).toBe(0);
    expect(instances.has(1)).toBe(false);
    frame(instances, enemies(2, 7));
    expect(sorted(slotXs(meshNamed(scene, 'body')))).toEqual([7, 8]);
  });

  it('never disposes a wrapper geometry, a shared part or a material on reset or growth', () => {
    const scene = new Group();
    const { art, shared } = testArt();
    const instances = new EnemyInstances(scene, art);
    frame(instances, enemies(1));
    const wrappers = instancedMeshes(scene).map(({ geometry }) => geometry);
    const disposed = vi.fn();
    for (const each of [...shared, ...wrappers]) each.addEventListener('dispose', disposed);

    frame(instances, enemies(INITIAL_CAPACITY * 3));
    instances.reset();
    frame(instances, enemies(2));

    expect(disposed).not.toHaveBeenCalled();
    // Grown meshes are built on the same wrappers.
    expect(instancedMeshes(scene).map(({ geometry }) => geometry)).toEqual(wrappers);
  });
});

describe('EnemyInstances meshes', () => {
  it('builds a type\'s meshes and the bar\'s only on the first instance, and asks only for registered ids', () => {
    const scene = new Group();
    const { art, asked } = testArt();
    const instances = new EnemyInstances(scene, art);
    expect(asked).toEqual([]);
    expect(scene.children).toHaveLength(0);
    frame(instances, enemies(2));
    expect(asked).toEqual([GRUNT, HEALTH_BAR_ID]);
  });

  it('accepts an enemy only when its parts and the bar\'s are registered', () => {
    const instances = (ids: string[]): EnemyInstances => new EnemyInstances(new Group(), testArt(ids).art);
    expect(instances([GRUNT, HEALTH_BAR_ID]).accepts(GRUNT)).toBe(true);
    expect(instances([GRUNT]).accepts(GRUNT)).toBe(false);
    expect(instances([HEALTH_BAR_ID]).accepts(GRUNT)).toBe(false);
    expect(instances([GRUNT, HEALTH_BAR_ID]).accepts('enemy.brute')).toBe(false);
  });

  it('sets up every mesh as the doc says: unculled, a fade per mesh, the depth material, the fill drawn last', () => {
    const scene = new Group();
    const { art, shared } = testArt();
    new EnemyInstances(scene, art).set(1, GRUNT, pose(1));
    const meshes = instancedMeshes(scene);
    expect(meshes).toHaveLength(3);
    for (const mesh of meshes) {
      expect(mesh.frustumCulled).toBe(false);
      expect(mesh.geometry.getAttribute(INSTANCE_FADE)).toBeDefined();
      // A wrapper, so the fade never lands on the artist's shared geometry.
      expect(shared).not.toContain(mesh.geometry);
    }
    const [bodyGeometry] = shared;
    expect(bodyGeometry instanceof BufferGeometry && bodyGeometry.getAttribute(INSTANCE_FADE)).toBeUndefined();
    expect(meshNamed(scene, 'body').customDepthMaterial).toBeInstanceOf(MeshDepthMaterial);
    expect(meshNamed(scene, 'body').castShadow).toBe(true);
    expect(meshNamed(scene, 'fill').renderOrder).toBe(1);
    expect(meshNamed(scene, 'backing').renderOrder).toBe(0);
  });

  it('poses each slot\'s walk as the scratch model at its distance, past the first frame\'s count and past 64', () => {
    const scene = new Group();
    const instances = new EnemyInstances(scene, testArt().art);
    frame(instances, enemies(1));
    const walked = (entity: number): number => entity * 0.137;
    const many = new Map([...enemies(INITIAL_CAPACITY + 6)].map(([entity, each]) => [entity, { ...each, walked: walked(entity) }]));
    frame(instances, many);

    const body = meshNamed(scene, 'body');
    const reference = gruntMesh();
    const probe = gruntMesh();
    for (const entity of [2, INITIAL_CAPACITY + 6]) {
      setWalkPhase(reference, walked(entity) / GRUNT_STRIDE);
      body.getMorphAt(slotOfX(body, entity), probe);
      expectClose(probe.morphTargetInfluences, reference.morphTargetInfluences);
    }
  });

  it('flags every per-instance buffer and the morph texture for upload on each frame', () => {
    const scene = new Group();
    const instances = new EnemyInstances(scene, testArt().art);
    // Three's setters only bump `version`: an unflagged morph texture keeps its first pose and walkers freeze.
    const versions = (): number[] =>
      instancedMeshes(scene).flatMap((mesh) => [
        mesh.instanceMatrix.version,
        mesh.instanceColor?.version ?? 0,
        mesh.morphTexture?.version ?? 0,
        fadeVersion(mesh),
      ]);
    frame(instances, enemies(2));
    expect(meshNamed(scene, 'body').morphTexture).not.toBeNull();
    const before = versions();
    const morphBefore = meshNamed(scene, 'body').morphTexture?.version ?? 0;
    frame(instances, new Map([...enemies(2)].map(([entity, each]) => [entity, { ...each, walked: 0.5 }])));
    const after = versions();
    for (const [i, version] of after.entries()) {
      if ((before[i] ?? 0) > 0 || version > 0) expect(version).toBeGreaterThan(before[i] ?? 0);
    }
    expect(meshNamed(scene, 'body').morphTexture?.version).toBeGreaterThan(morphBefore);
  });

  it('writes the fade to the enemy\'s slot in its part meshes and both bar meshes', () => {
    const scene = new Group();
    const instances = new EnemyInstances(scene, testArt().art);
    instances.begin();
    instances.set(1, GRUNT, pose(1, { fade: 0.2 }));
    instances.set(2, GRUNT, pose(2, { fade: 0.6 }));
    instances.end();
    const body = meshNamed(scene, 'body');
    expect(body.geometry.getAttribute(INSTANCE_FADE).getX(slotOfX(body, 1))).toBeCloseTo(0.2);
    // The bar's centre stands over the enemy; its parts share one slot table.
    const barSlot = slotOfX(meshNamed(scene, 'backing'), 1);
    for (const name of ['backing', 'fill']) {
      expect(meshNamed(scene, name).geometry.getAttribute(INSTANCE_FADE).getX(barSlot)).toBeCloseTo(0.2);
    }
  });

  it('places the bar at the anchor height facing the camera, and the fill and its colour from healthBarFill', () => {
    const scene = new Group();
    const instances = new EnemyInstances(scene, testArt().art);
    instances.set(1, GRUNT, pose(4, { health: 0.4 }));
    instances.end();
    const anchor = createModel(GRUNT).getObjectByName('healthBarAnchor')?.position.y ?? Number.NaN;
    const bar = new Matrix4().compose(
      toScene(4, 2, anchor, new Vector3()),
      new Quaternion().setFromEuler(CAMERA_ROTATION),
      new Vector3(1, 1, 1),
    );
    const fill = { matrix: new Matrix4(), color: new Color() };
    healthBarFill(0.4, 0.4, fill);

    expectClose(meshNamed(scene, 'backing').getMatrixAt(0, new Matrix4()).elements, bar.elements);
    expectClose(meshNamed(scene, 'fill').getMatrixAt(0, new Matrix4()).elements, bar.clone().multiply(fill.matrix).elements);
    expect(meshNamed(scene, 'fill').getColorAt(0, new Color()).getHex()).toBe(fill.color.getHex());
  });

  it('draws no bar for an enemy without health', () => {
    const instances = new EnemyInstances(new Group(), testArt().art);
    instances.set(1, GRUNT, pose(1, { health: undefined }));
    instances.end();
    expect(instances.has(1)).toBe(true);
    expect(instances.hasBar(1)).toBe(false);
  });

  it('raises an instance and its bar by its lift', () => {
    const scene = new Group();
    const instances = new EnemyInstances(scene, testArt().art);
    instances.set(1, GRUNT, pose(4, { lift: 1.5 }));
    instances.end();
    const anchor = createModel(GRUNT).getObjectByName('healthBarAnchor')?.position.y ?? Number.NaN;
    const at = (name: string): Vector3 => new Vector3().setFromMatrixPosition(meshNamed(scene, name).getMatrixAt(0, new Matrix4()));
    expect(at('body').y).toBeCloseTo(1.5);
    expect(at('backing').y).toBeCloseTo(1.5 + anchor);
  });
});

/** An enemy as `addEnemyComponents` builds one, standing still at `(x, y)` `distance` along its lane. */
/** An entity id no world here creates: a leaked enemy the sim has already destroyed. */
const GONE = 9999;
/** A crater due east of where the test hops leak. */
const CRATER = { x: 12.5, y: 4 } as const;

function leaked(entity: Entity, x: number, y: number, tick: number): GameEvent {
  return { type: 'enemyLeaked', entity, x, y, assetId: GRUNT, fill: 1, tick };
}

function addEnemy(world: World, x: number, y: number, distance = 2): Entity {
  const entity = world.create();
  world.add(entity, Enemy, { type: 'grunt' });
  world.add(entity, Position, { x, y });
  world.add(entity, PreviousPosition, { x: x - 0.05, y });
  world.add(entity, Facing, { angle: 0.7 });
  world.add(entity, PathProgress, { lane: 0, distance });
  world.add(entity, Speed, { tilesPerSecond: 1.5 });
  world.add(entity, Health, { current: 6, max: 10 });
  world.add(entity, Renderable, { assetId: GRUNT });
  world.add(entity, Selectable, {});
  return entity;
}

describe('EntitySync with instances', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  function synced(art = testArt().art): { world: World; scene: Scene; sync: EntitySync; instances: EnemyInstances } {
    const scene = new Scene();
    const instances = new EnemyInstances(scene, art);
    return { world: createWorld({ seed: 1 }), scene, sync: new EntitySync(scene, instances), instances };
  }

  it('draws a looked-at enemy as an object and back as an instance, never both or neither', () => {
    const { world, scene, sync, instances } = synced();
    const enemy = addEnemy(world, 3, 4);
    const hovered = new Set([enemy]);
    const objects = (): number => scene.children.filter((child) => !(child instanceof InstancedMesh)).length;

    sync.update(world, 0.5);
    expect([sync.objectFor(enemy), instances.has(enemy)]).toEqual([undefined, true]);
    expect(objects()).toBe(0);

    sync.update(world, 0.5, hovered);
    expect(sync.objectFor(enemy)).toBeDefined();
    expect(sync.healthBarFor(enemy)).toBeDefined();
    expect(instances.has(enemy)).toBe(false);
    expect(instances.hasBar(enemy)).toBe(false);
    for (const mesh of instancedMeshes(scene)) expect(mesh.count).toBe(0);

    sync.update(world, 0.5);
    expect([sync.objectFor(enemy), sync.healthBarFor(enemy), instances.has(enemy)]).toEqual([undefined, undefined, true]);
    // The model and its bar are gone from the scene, not just from the table.
    expect(objects()).toBe(0);
  });

  it('draws an instance with the transform, fade and bar health its object would get', () => {
    const { world, scene, sync } = synced();
    const enemy = addEnemy(world, 3, 4, SPAWN_FADE_TILES / 3);
    const objectScene = new Scene();
    const objects = new EntitySync(objectScene);
    sync.update(world, 0.25);
    objects.update(world, 0.25);
    objectScene.updateMatrixWorld();

    const object = objects.objectFor(enemy);
    if (object === undefined) throw new Error('no object');
    const body = meshNamed(scene, 'body');
    const instance = body.getMatrixAt(0, new Matrix4());
    expectClose(instance.elements, object.matrixWorld.elements);

    const fade = spawnFade({ lane: 0, distance: SPAWN_FADE_TILES / 3 }, { tilesPerSecond: 1.5 }, 0.25);
    for (const mesh of instancedMeshes(scene)) expect(mesh.geometry.getAttribute(INSTANCE_FADE).getX(0)).toBeCloseTo(fade);
    const fill = { matrix: new Matrix4(), color: new Color() };
    healthBarFill(0.6, 0.6, fill);
    expect(meshNamed(scene, 'fill').getColorAt(0, new Color()).getHex()).toBe(fill.color.getHex());
  });

  it('keeps entities that aren\'t enemies, and enemies without parts, as objects', () => {
    const { world, sync, instances } = synced(testArt([HEALTH_BAR_ID]).art);
    const enemy = addEnemy(world, 3, 4);
    const notEnemy = world.create();
    world.add(notEnemy, Position, { x: 1, y: 1 });
    world.add(notEnemy, Renderable, { assetId: GRUNT });
    sync.update(world, 0);
    expect(sync.objectFor(enemy)).toBeDefined();
    expect(sync.objectFor(notEnemy)).toBeDefined();
    expect(instances.has(enemy)).toBe(false);
  });

  it('with the real registry, draws grunts and brutes as walking instances with bars, and warns about nothing', () => {
    const warn = vi.spyOn(console, 'warn');
    const scene = new Scene();
    const instances = new EnemyInstances(scene, { isInstanced, instanced, createModel, healthBarFill });
    const sync = new EntitySync(scene, instances);
    const world = createWorld({ seed: 1 });
    const grunt = addEnemy(world, 3, 4);
    const brute = addEnemy(world, 5, 4);
    world.add(brute, Renderable, { assetId: 'enemy.brute' });
    sync.update(world, 0);

    for (const enemy of [grunt, brute]) {
      expect(sync.objectFor(enemy)).toBeUndefined();
      expect(instances.has(enemy)).toBe(true);
      expect(instances.hasBar(enemy)).toBe(true);
    }
    const meshes = instancedMeshes(scene);
    const bodies = meshes.filter((mesh) => mesh.castShadow);
    expect(bodies.length).toBeGreaterThanOrEqual(2);
    for (const mesh of bodies) {
      // The walk reaches the GPU only through the morph texture, and the fade's shadow through the depth material.
      expect(mesh.morphTexture).not.toBeNull();
      expect(mesh.customDepthMaterial).toBeDefined();
    }
    expect(meshNamed(scene, 'fill').renderOrder).toBe(1);
    expect(meshNamed(scene, 'fill').instanceColor).not.toBeNull();
    expect(warn).not.toHaveBeenCalled();
  });

  it('empties the instances on clear', () => {
    const { world, sync, instances } = synced();
    const enemy = addEnemy(world, 3, 4);
    sync.update(world, 0);
    sync.clear();
    expect(instances.has(enemy)).toBe(false);
  });

  it('draws a leak\'s hop as an instance of its type, without a bar, in the meshes walkers already use', () => {
    const { world, scene, sync, instances } = synced();
    addEnemy(world, 3, 4);
    sync.update(world, 0.5);
    const meshes = instancedMeshes(scene);
    const before = { children: scene.children.length, meshes: meshes.length };

    sync.handle([leaked(GONE, 6, 4, 0)], CRATER);
    sync.update(world, 0.5);
    expect(instances.has(GONE)).toBe(true);
    expect(instances.hasBar(GONE)).toBe(false);
    // No new object or mesh, so no draw call: the hop is one more instance in the grunt's body mesh.
    expect({ children: scene.children.length, meshes: instancedMeshes(scene).length }).toEqual(before);
    expect(instancedMeshes(scene)).toEqual(meshes);
    expect(meshNamed(scene, 'body').count).toBe(2);
    expect(meshNamed(scene, 'fill').count).toBe(1);
    // Slot 1, after the walker's: half a tick into the hop, as the clock's tick 0 plus alpha 0.5.
    const hop = new Vector3().setFromMatrixPosition(meshNamed(scene, 'body').getMatrixAt(1, new Matrix4()));
    expectClose(hop.toArray(), toScene(6 + (CRATER.x - 6) * (0.5 / HOP_TICKS), 4, hopLift(0.5 / HOP_TICKS), new Vector3()).toArray());
    expect(meshNamed(scene, 'body').geometry.getAttribute(INSTANCE_FADE).getX(1)).toBe(1);
  });

  it('drops the hop once it lands, and on clear', () => {
    const { world, sync, instances } = synced();
    sync.handle([leaked(GONE, 6, 4, 0)], CRATER);
    sync.update(world, 0);
    expect(instances.has(GONE)).toBe(true);
    sync.clear();
    sync.update(world, 0);
    expect(instances.has(GONE)).toBe(false);

    // Leaked HOP_TICKS before the clock's tick 0, so it has just landed.
    sync.handle([leaked(GONE, 6, 4, -HOP_TICKS)], CRATER);
    sync.update(world, 0);
    expect(instances.has(GONE)).toBe(false);
    sync.handle([leaked(GONE, 6, 4, 1 - HOP_TICKS)], CRATER);
    sync.update(world, 0);
    expect(instances.has(GONE)).toBe(true);
  });

  it('draws no hop on a map without a crater, so the enemy vanishes at the exit', () => {
    const { world, sync, instances } = synced();
    sync.handle([leaked(GONE, 6, 4, 0)], null);
    sync.update(world, 0);
    expect(instances.has(GONE)).toBe(false);
  });
});

describe('pickAt with instanced enemies', () => {
  const RECT = { left: 0, top: 0, width: 800, height: 600 } as const;

  function game(): {
    world: World;
    tower: Entity;
    draw: () => void;
    pick: (x: number, y: number, elevation: number) => Entity | null;
    /** `pick` without the instances: objects and the tile fallback only. */
    pickObjects: (x: number, y: number, elevation: number) => Entity | null;
    instances: EnemyInstances;
    sync: EntitySync;
    camera: ReturnType<typeof createIsoCamera>['camera'];
  } {
    const world = createWorld({ seed: 1 });
    setupGame(world);
    const [first] = [...world.query(Tower, Selectable)];
    if (first === undefined) throw new Error('no tower');
    const scene = new Scene();
    const instances = new EnemyInstances(scene, testArt().art);
    const sync = new EntitySync(scene, instances);
    const map = selectMap(world);
    const core = map.regions[map.start]?.core;
    if (core === undefined) throw new Error('no start region');
    const iso = createIsoCamera();
    iso.fit(core.size);
    iso.apply({ center: { x: core.x + core.size / 2, y: core.y + core.size / 2 }, zoom: 1 }, RECT.width, RECT.height);
    const draw = (): void => {
      sync.update(world, 1);
      scene.updateMatrixWorld();
    };
    return {
      world,
      tower: first[0],
      draw,
      pick: (x, y, elevation) => {
        const point = projectTo(iso.camera, RECT, x, y, elevation);
        return pickAt(world, (entity) => sync.objectFor(entity), iso.camera, RECT, point, (ray) => instances.raycast(ray)).entity;
      },
      pickObjects: (x, y, elevation) => {
        const point = projectTo(iso.camera, RECT, x, y, elevation);
        return pickAt(world, (entity) => sync.objectFor(entity), iso.camera, RECT, point).entity;
      },
      instances,
      sync,
      camera: iso.camera,
    };
  }

  function towerAt(world: World, tower: Entity): { x: number; y: number } {
    const position = world.get(tower, Position);
    if (position === undefined) throw new Error('tower has no position');
    return position;
  }

  it('picks an instanced enemy under the cursor', () => {
    const { world, tower, draw, pick, pickObjects, instances } = game();
    const { x, y } = towerAt(world, tower);
    const at = { x: Math.floor(x) + 3.5, y: Math.floor(y) + 0.5 };
    const enemy = addEnemy(world, at.x, at.y);
    draw();
    expect(instances.has(enemy)).toBe(true);
    // Aimed high on the body, so the tile fallback alone doesn't find it.
    expect(pickObjects(at.x, at.y, 0.6)).not.toBe(enemy);
    expect(pick(at.x, at.y, 0.6)).toBe(enemy);
  });

  it('picks the nearer of an enemy and a tower along the ray', () => {
    const { world, tower, draw, pick, camera } = game();
    const { x, y } = towerAt(world, tower);
    // One tile toward the camera from the tower's centre, so the ray through the enemy goes on into the tower.
    const toCamera = camera.getWorldDirection(new Vector3()).negate();
    const flat = Math.hypot(toCamera.x, toCamera.z);
    const front = addEnemy(world, x + toCamera.x / flat, y + toCamera.z / flat);
    draw();
    expect(pick(x + toCamera.x / flat, y + toCamera.z / flat, 0.3)).toBe(front);

    // Behind the tower instead: the tower is nearer.
    world.add(front, Position, { x: x - (0.6 * toCamera.x) / flat, y: y - (0.6 * toCamera.z) / flat });
    world.add(front, PreviousPosition, { x: x - (0.6 * toCamera.x) / flat, y: y - (0.6 * toCamera.z) / flat });
    draw();
    expect(pick(x - (0.6 * toCamera.x) / flat, y - (0.6 * toCamera.z) / flat, 0.3)).toBe(tower);
  });

  it('finds an enemy after it has walked away from where every enemy stood at the first pick', () => {
    const { world, tower, draw, pick, pickObjects } = game();
    const { x, y } = towerAt(world, tower);
    const enemy = addEnemy(world, x + 3, y + 0.5);
    addEnemy(world, x + 3.5, y + 0.5);
    draw();
    expect(pick(x + 3, y + 0.5, 0.3)).toBe(enemy);

    // Mid-tile, aimed high on the body: the ray meets the ground a tile further on, so only the instance hit finds it.
    // North-east of the tower, in the start region; to its south-west lies the west region, in the fog (#455).
    const away = { x: Math.floor(x) + 3.5, y: Math.floor(y) - 3.5 };
    world.add(enemy, Position, away);
    world.add(enemy, PreviousPosition, away);
    draw();
    expect(pickObjects(away.x, away.y, 0.6)).not.toBe(enemy);
    expect(pick(away.x, away.y, 0.6)).toBe(enemy);
  });

  it('drops the instance hit, and the tile fallback, for an enemy in the fog (#455)', () => {
    const { world, tower, draw, pick, instances, camera } = game();
    const { x, y } = towerAt(world, tower);
    // South-west of the tower, across the start region's west border: the west region is locked.
    const fogged = { x: Math.floor(x) - 3.5, y: Math.floor(y) + 3.5 };
    const enemy = addEnemy(world, fogged.x, fogged.y);
    draw();
    const raycaster = new Raycaster();
    const ndc = toScene(fogged.x, fogged.y, 0.6, new Vector3()).project(camera);
    raycaster.setFromCamera(new Vector2(ndc.x, ndc.y), camera);
    expect(instances.raycast(raycaster)?.entity).toBe(enemy);
    expect(pick(fogged.x, fogged.y, 0.6)).toBeNull();
    expect(pick(fogged.x, fogged.y, 0)).toBeNull();
  });

  it('ignores an instance whose entity is not Selectable', () => {
    const { world, tower, draw, pick } = game();
    const { x, y } = towerAt(world, tower);
    const enemy = addEnemy(world, x + 3, y + 0.5);
    world.remove(enemy, Selectable);
    draw();
    expect(pick(x + 3, y + 0.5, 0.3)).not.toBe(enemy);
  });

  it('never picks a hop, even under the cursor', () => {
    const { world, tower, draw, pick, instances, sync } = game();
    const { x, y } = towerAt(world, tower);
    const at = { x: Math.floor(x) + 3.5, y: Math.floor(y) + 0.5 };
    sync.handle([leaked(GONE, at.x, at.y, selectClock(world).tick)], selectMap(world).crater);
    draw();
    expect(instances.has(GONE)).toBe(true);
    const lift = hopLift(1 / HOP_TICKS);
    expect(pick(at.x, at.y, lift + 0.6)).not.toBe(GONE);

    // The same spot with a walker on it picks the walker: only the hop is skipped.
    const enemy = addEnemy(world, at.x, at.y);
    world.add(enemy, PreviousPosition, at);
    draw();
    expect(pick(at.x, at.y, 0.6)).toBe(enemy);
  });

  it('casts against nothing before the first instance', () => {
    const { instances } = game();
    expect(instances.raycast(new Raycaster())).toBeNull();
  });
});

/**
 * Model registry: asset id -> factory for a fresh Object3D.
 * Owner: artist. Conventions in docs/ARCHITECTURE.md, "Assets": 1 unit = 1 tile,
 * origin at the centre of the footprint on the ground, facing +x.
 *
 * Factories are called once per entity, so share geometries and materials
 * between calls; the renderer does not dispose them. One exception: each
 * `indicator.healthbar` owns its fill material so it can be recoloured alone.
 * The renderer doesn't dispose that one either; GC reclaims it.
 *
 * Enemies and the health bar also have instanced parts (`instanced`), on the
 * same geometries as their models, with materials that dither by `INSTANCE_FADE`
 * and whose enemy parts tint by `INSTANCE_TINT`.
 */
import { BoxGeometry, Mesh, MeshStandardMaterial, type Object3D } from 'three';
import { createAcidTower, createAcidTowerTier2 } from './acid.ts';
import { createBolt } from './bolt.ts';
import { createDroplet } from './droplet.ts';
import { BRUTE_PARTS, createBrute } from './brute.ts';
import { createDeposit } from './deposit.ts';
import { GRUNT_PARTS, createGrunt } from './grunt.ts';
import { HEALTH_BAR_PARTS, createHealthBar } from './healthbar.ts';
import { createRangeIndicator, createTileIndicator } from './indicators.ts';
import { createBuildSiteMarker } from './marker.ts';
import { createMine } from './mine.ts';
import { MOUNTAINS } from './mountain.ts';
import { ROCK, TREE, TUFT, type InstancedPart } from './props.ts';
import { createTower, createTowerTier2 } from './tower.ts';
import { createVolcano } from './volcano.ts';

export { INSTANCE_FADE, setSpawnFade } from './fade.ts';
export { FOG_LOOK } from './fog.ts';
export { armourBarFill, healthBarFill } from './healthbar.ts';
export { STATUS_TINT, setLook, setStatusTint, type Look, type StatusTint } from './looks.ts';
export { MOUNTAIN_IDS } from './mountain.ts';
export type { InstancedPart } from './props.ts';
export { TERRAIN_LOOK } from './terrain.ts';
export { INSTANCE_TINT, writeInstanceTint } from './tint.ts';
export { CRATER_LAVA_HEIGHT, CRATER_RIM_HEIGHT, setVolcanoFill } from './volcano.ts';

export type ModelFactory = () => Object3D;

const registry = new Map<string, ModelFactory>([
  ['deposit.gold', createDeposit],
  ['enemy.brute', createBrute],
  ['enemy.grunt', createGrunt],
  ['indicator.healthbar', createHealthBar],
  ['indicator.range', createRangeIndicator],
  ['indicator.tile', createTileIndicator],
  ['marker.buildSite', createBuildSiteMarker],
  ['mine.gold', createMine],
  ['projectile.acid', createDroplet],
  ['projectile.bolt', createBolt],
  ['tower.acid', createAcidTower],
  ['tower.acid.2', createAcidTowerTier2],
  ['tower.basic', createTower],
  ['tower.basic.2', createTowerTier2],
  ['volcano.crater', createVolcano],
]);

const placeholderGeometry = new BoxGeometry(0.6, 0.6, 0.6).translate(0, 0.3, 0);
const placeholderMaterial = new MeshStandardMaterial({ color: 0xff00ff });
const warned = new Set<string>();

function createPlaceholder(): Object3D {
  const mesh = new Mesh(placeholderGeometry, placeholderMaterial);
  mesh.castShadow = true;
  return mesh;
}

/** Whether `createModel(assetId)` has a model registered for the id, rather than the placeholder. */
export function hasModel(assetId: string): boolean {
  return registry.has(assetId);
}

/** A new instance of the model for `assetId`, or a magenta cube (with one warning per id) if none is registered. */
export function createModel(assetId: string): Object3D {
  const factory = registry.get(assetId);
  if (factory !== undefined) return factory();
  if (!warned.has(assetId)) {
    warned.add(assetId);
    console.warn(`No model registered for asset '${assetId}'; rendering a placeholder`);
  }
  return createPlaceholder();
}

const instancedRegistry = new Map<string, readonly InstancedPart[]>([
  ['enemy.brute', BRUTE_PARTS],
  ['enemy.grunt', GRUNT_PARTS],
  ['indicator.healthbar', HEALTH_BAR_PARTS],
  ['prop.rock', ROCK],
  ['prop.tree', TREE],
  ['prop.tuft', TUFT],
  ...MOUNTAINS,
]);

const warnedInstanced = new Set<string>();
const placeholderParts: readonly InstancedPart[] = [
  { name: 'placeholder', geometry: placeholderGeometry, material: placeholderMaterial, castShadow: true, receiveShadow: false },
];

/**
 * The parts of a model drawn many times, for render plumbing to draw as one `InstancedMesh` (or one merged mesh) per
 * part: props and terrain tiles (`prop.tree`, `prop.rock`, `prop.tuft`, `terrain.mountain.N`), and enemies and their
 * health bar once registered (test with `isInstanced`). Same conventions as `createModel` for the same id: 1 unit = 1
 * tile, origin and facing as the id's model has them (props and terrain fit their tile and stand on the ground; the
 * health bar is centred on its origin). Geometries and materials are shared; never mutate or dispose
 * them. Unknown ids get the magenta cube, with one warning per id.
 */
export function instanced(assetId: string): readonly InstancedPart[] {
  const parts = instancedRegistry.get(assetId);
  if (parts !== undefined) return parts;
  if (!warnedInstanced.has(assetId)) {
    warnedInstanced.add(assetId);
    console.warn(`No instanced model registered for asset '${assetId}'; rendering a placeholder`);
  }
  return placeholderParts;
}

/** Whether `instanced(assetId)` has parts registered for the id: plumbing's test for drawing an enemy as an instance. */
export function isInstanced(assetId: string): boolean {
  return instancedRegistry.has(assetId);
}

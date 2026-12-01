/**
 * Model registry: asset id -> factory for a fresh Object3D.
 * Owner: artist. Conventions in docs/ARCHITECTURE.md, "Assets": 1 unit = 1 tile,
 * origin at the centre of the footprint on the ground, facing +x.
 *
 * Factories are called once per entity, so share geometries and materials
 * between calls; the renderer does not dispose them. One exception: each
 * `indicator.healthbar` owns its fill material so it can be recoloured alone.
 * The renderer doesn't dispose that one either; GC reclaims it.
 */
import { BoxGeometry, Mesh, MeshStandardMaterial, type Object3D } from 'three';
import { createBolt } from './bolt.ts';
import { createBrute } from './brute.ts';
import { createDeposit } from './deposit.ts';
import { createGrunt } from './grunt.ts';
import { createHealthBar } from './healthbar.ts';
import { createRangeIndicator, createTileIndicator } from './indicators.ts';
import { createMine } from './mine.ts';
import { createPathTile } from './path.ts';
import { createTower } from './tower.ts';

export { setSpawnFade } from './fade.ts';
export { setLook, type Look } from './looks.ts';

export type ModelFactory = () => Object3D;

const registry = new Map<string, ModelFactory>([
  ['deposit.gold', createDeposit],
  ['enemy.brute', createBrute],
  ['enemy.grunt', createGrunt],
  ['indicator.healthbar', createHealthBar],
  ['indicator.range', createRangeIndicator],
  ['indicator.tile', createTileIndicator],
  ['mine.gold', createMine],
  ['projectile.bolt', createBolt],
  ['terrain.path', createPathTile],
  ['tower.basic', createTower],
]);

const placeholderGeometry = new BoxGeometry(0.6, 0.6, 0.6).translate(0, 0.3, 0);
const placeholderMaterial = new MeshStandardMaterial({ color: 0xff00ff });
const warned = new Set<string>();

function createPlaceholder(): Object3D {
  const mesh = new Mesh(placeholderGeometry, placeholderMaterial);
  mesh.castShadow = true;
  return mesh;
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

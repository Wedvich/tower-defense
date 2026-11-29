import { BoxGeometry, ConeGeometry, CylinderGeometry, Group, Mesh, OctahedronGeometry, type BufferGeometry, type Material } from 'three';
import { MATERIALS } from './palette.ts';

/** Height of the barrel's axis above the ground; `projectile.bolt` flies at this height so it leaves the muzzle. */
export const MUZZLE_HEIGHT = 0.95;

/** Pivot of the `head` group; head parts are placed relative to it. */
const HEAD_BASE = 0.8;
const MUZZLE_Y = MUZZLE_HEIGHT - HEAD_BASE;

// Built once; every tower shares these.
const plinthGeometry = new CylinderGeometry(0.4, 0.44, 0.18, 8).translate(0, 0.09, 0);
const columnGeometry = new CylinderGeometry(0.2, 0.27, 0.56, 6).translate(0, 0.46, 0);
const collarGeometry = new CylinderGeometry(0.25, 0.25, 0.06, 8).translate(0, 0.77, 0);
const spikeGeometry = new ConeGeometry(0.05, 0.12, 4).translate(0, 0.86, 0);
const housingGeometry = new BoxGeometry(0.42, 0.26, 0.38).translate(-0.04, MUZZLE_Y, 0);
const barrelGeometry = new CylinderGeometry(0.07, 0.085, 0.32, 6).rotateZ(-Math.PI / 2).translate(0.31, MUZZLE_Y, 0);
const muzzleGeometry = new CylinderGeometry(0.105, 0.105, 0.06, 6).rotateZ(-Math.PI / 2).translate(0.465, MUZZLE_Y, 0);
const finGeometry = new BoxGeometry(0.16, 0.14, 0.04).translate(-0.27, MUZZLE_Y + 0.04, 0);
const coreGeometry = new OctahedronGeometry(0.1).scale(1, 1.6, 1).translate(-0.04, MUZZLE_Y + 0.29, 0);

function part(geometry: BufferGeometry, material: Material, z = 0): Mesh {
  const mesh = new Mesh(geometry, material);
  mesh.position.z = z;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

/**
 * `tower.basic`: octagonal stone plinth, steel column and turret head; ~0.88 tiles wide, ~1.25 tall.
 * Front (+x) reads from the barrel; tail fins mark the back, a glowing core sits on top.
 *
 * Named parts:
 * - `head`: the turret (housing, barrel, fins, core). Rotate around y to aim; pivots on the tower's axis.
 */
export function createTower(): Group {
  const tower = new Group();
  tower.name = 'tower.basic';

  const head = new Group();
  head.name = 'head';
  head.position.y = HEAD_BASE;
  head.add(
    part(housingGeometry, MATERIALS.towerSteel),
    part(barrelGeometry, MATERIALS.towerDark),
    part(muzzleGeometry, MATERIALS.towerSteel),
    part(finGeometry, MATERIALS.towerDark, -0.12),
    part(finGeometry, MATERIALS.towerDark, 0.12),
    part(coreGeometry, MATERIALS.energy),
  );

  tower.add(
    part(plinthGeometry, MATERIALS.towerStone),
    part(columnGeometry, MATERIALS.towerSteel),
    part(collarGeometry, MATERIALS.towerDark),
    part(spikeGeometry, MATERIALS.towerDark),
    head,
  );
  return tower;
}

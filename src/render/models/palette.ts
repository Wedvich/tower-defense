/**
 * Shared palette and materials. Towers cool/metallic, enemies warm, terrain muted.
 * Materials are module singletons: every model instance reuses them.
 */
import { MeshBasicMaterial, MeshStandardMaterial } from 'three';

export const PALETTE = {
  enemySkin: 0xc8553d,
  enemyDark: 0x7a2e22,
  enemyAccent: 0xf2c14e,
  eye: 0x1a1410,
  path: 0xb59a6d,
  towerStone: 0x6b7587,
  towerSteel: 0xa9bcd6,
  towerDark: 0x2c3442,
  energy: 0x7ff3ff,
} as const;

function flat(color: number): MeshStandardMaterial {
  return new MeshStandardMaterial({ color, flatShading: true, roughness: 0.85, metalness: 0 });
}

function metal(color: number): MeshStandardMaterial {
  return new MeshStandardMaterial({ color, flatShading: true, roughness: 0.55, metalness: 0.2 });
}

export const MATERIALS = {
  enemySkin: flat(PALETTE.enemySkin),
  enemyDark: flat(PALETTE.enemyDark),
  enemyAccent: flat(PALETTE.enemyAccent),
  eye: flat(PALETTE.eye),
  path: new MeshStandardMaterial({ color: PALETTE.path, roughness: 1, metalness: 0 }),
  towerStone: flat(PALETTE.towerStone),
  towerSteel: metal(PALETTE.towerSteel),
  towerDark: metal(PALETTE.towerDark),
  // Unlit so bolts and the tower's core stay bright in shadow; ties projectile to its tower.
  energy: new MeshBasicMaterial({ color: PALETTE.energy }),
} as const;

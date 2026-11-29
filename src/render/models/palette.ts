/**
 * Shared palette and materials. Towers cool/metallic, enemies warm, terrain muted.
 * Materials are module singletons: every model instance reuses them.
 */
import { MeshStandardMaterial } from 'three';

export const PALETTE = {
  enemySkin: 0xc8553d,
  enemyDark: 0x7a2e22,
  enemyAccent: 0xf2c14e,
  eye: 0x1a1410,
  path: 0xb59a6d,
} as const;

function flat(color: number): MeshStandardMaterial {
  return new MeshStandardMaterial({ color, flatShading: true, roughness: 0.85, metalness: 0 });
}

export const MATERIALS = {
  enemySkin: flat(PALETTE.enemySkin),
  enemyDark: flat(PALETTE.enemyDark),
  enemyAccent: flat(PALETTE.enemyAccent),
  eye: flat(PALETTE.eye),
  path: new MeshStandardMaterial({ color: PALETTE.path, roughness: 1, metalness: 0 }),
} as const;

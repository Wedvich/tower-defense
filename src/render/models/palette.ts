/**
 * Shared palette and materials. Towers cool/metallic, enemies warm, terrain muted.
 * Materials are module singletons: every model instance reuses them.
 */
import { MeshBasicMaterial, MeshStandardMaterial } from 'three';
import { PartsMaterial } from './merge.ts';

export const PALETTE = {
  enemySkin: 0xc8553d,
  enemyDark: 0x7a2e22,
  enemyAccent: 0xf2c14e,
  eye: 0x1a1410,
  // Brute: purple, unlike anything else on screen (warm grunts, teal bolts, yellow outline, green-red health bars).
  bruteSkin: 0x8a4fc8,
  bruteDark: 0x45226e,
  bruteTusk: 0xeee2c4,
  path: 0xb59a6d,
  towerStone: 0x6b7587,
  towerSteel: 0xa9bcd6,
  towerDark: 0x2c3442,
  energy: 0x7ff3ff,
  // Range circle and tile outline: near-white with a cool cast, so it reads on both grass and dirt.
  groundIndicator: 0xe6f8ff,
  // Health bar: ramp runs high -> mid -> low; frame and track stay dark so the fill pops on grass and path.
  healthHigh: 0x5fd35b,
  healthMid: 0xf2c14e,
  healthLow: 0xe0402f,
  healthFrame: 0x14110f,
  healthTrack: 0x4a2620,
  // Looks (looks.ts): a warm outline stands out against the cool towers; ghosts lean pale, blocked ones red.
  lookSelected: 0xffd54a,
  lookGhost: 0xd8f4ff,
  lookBlocked: 0xff3b30,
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
  // Merged models (merge.ts): same surface as `flat`, coloured per vertex.
  flatParts: new PartsMaterial({ roughness: 0.85, metalness: 0 }),
  path: new MeshStandardMaterial({ color: PALETTE.path, roughness: 1, metalness: 0 }),
  towerStone: flat(PALETTE.towerStone),
  towerSteel: metal(PALETTE.towerSteel),
  towerDark: metal(PALETTE.towerDark),
  // Unlit so bolts and the tower's core stay bright in shadow; ties projectile to its tower.
  energy: new MeshBasicMaterial({ color: PALETTE.energy }),
  // Unlit: indicators read the same in sun and shadow.
  healthFrame: new MeshBasicMaterial({ color: PALETTE.healthFrame }),
  healthTrack: new MeshBasicMaterial({ color: PALETTE.healthTrack }),
} as const;

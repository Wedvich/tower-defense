/**
 * Shared palette and materials. Towers cool/metallic, enemies warm, terrain muted.
 * Materials are module singletons: every model instance reuses them.
 */
import { MeshBasicMaterial, MeshStandardMaterial } from 'three';
import { DitherBasicMaterial, DitherDepthMaterial, DitherPartsMaterial } from './dither.ts';
import { FinishPartsMaterial, PartsMaterial, type Finish } from './merge.ts';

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
  // Tier-2 trim (#610): duller and browner than `gold`, so an upgraded tower never reads as a gold deposit or bounty.
  towerBrass: 0xb8914a,
  // Acid tower (#651): a sickly yellow-green vat, lighter than grass so it stands off the ground in greyscale too, and
  // copper, redder than `towerBrass`, so neither tier reads as a basic tower.
  acidVat: 0xa4bd3e,
  copper: 0xc0703c,
  // The acid itself, unlit like `energy`: the glass head and the nozzle tip glow the colour of the shot.
  acidGlow: 0xc6ff3a,
  // Corroded enemies (#653): acid lime with no blue, yellower than grass, so a tinted enemy pops off the ground.
  corrodedTint: 0xb8ff00,
  energy: 0x7ff3ff,
  // Armour break (#652): a cold near-white glint, the steel catching the light as the plates come off.
  armourGlint: 0xdde8f4,
  // Near-white cyan: the upgrade flash reads as the core's energy at full power, not as fire or a hit.
  upgradeFlash: 0xe8fdff,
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
  // Upgrade (#633): the UI's `--ui-accent`, so the previewed range ring reads as the upgrade panel's and never as the plain one.
  lookUpgrade: 0xf2a623,
  // Gold (#204): the kill bounty text and the HUD counter (#209) share it. Damage numbers stay white so yellow means gold.
  gold: 0xffc83d,
  goldDark: 0xb87a10,
  // Deposits (#253): warm grey stone, muted like terrain, so the gold in it is what pops.
  rock: 0x8c8478,
  rockDark: 0x5f5a52,
  // Gold-stained soil under a deposit (#600): warm ochre between the grass and `goldDark`, so the tile reads gold zoomed out.
  goldSoil: 0x9a7a2e,
  // Terrain (#287), from Martin's big-map mock-up: muted greens and greys so units, lanes and deposits pop.
  grass: 0x5d7a46,
  forestFloor: 0x46623a,
  mountainFloor: 0x6f6a60,
  canopy: 0x41763a,
  canopyDark: 0x2f5a2c,
  trunk: 0x5a3f2a,
  tuft: 0x7d9a4f,
  tuftDark: 0x4b6a39,
  // Faintly cool, so a cap reads as snow and not as the white selection and indicator colours.
  snow: 0xdfe6ea,
  grid: 0x000000,
  // Volcano (#446): dark basalt, so the lava is what pops; the foot leans warm-grey to sit on the grass.
  // The foot's outer edge (#464): scorched earth between grass and basalt, so the cone fades into the grass.
  volcanoScorch: 0x524f3c,
  volcanoFoot: 0x655c54,
  volcanoRock: 0x544b46,
  volcanoDark: 0x3a3330,
  volcanoAsh: 0x7a7068,
  // Lava ramp: crust when the meter is empty, orange half full, yellow-white about to erupt.
  lavaCool: 0x5e1406,
  lava: 0xff4a10,
  lavaHot: 0xffd36a,
} as const;

/** Surfaces: `flat` for stone and skin, `metal` for tower steel, `unlit` for glowing parts. */
export const FINISHES = {
  flat: { roughness: 0.85, metalness: 0 },
  metal: { roughness: 0.55, metalness: 0.2 },
  unlit: { roughness: 1, metalness: 0, unlit: true },
} as const satisfies Record<string, Finish>;

/**
 * Armour's one steel (#653): the towers' steel, so armour reads as metal on the enemy and apart from the health ramp.
 * The bar's armour segment, the armour damage numbers (damageText.ts) and `effect.armourBreak`'s plates all read it.
 */
export const ARMOUR_STEEL = PALETTE.towerSteel;
/** Corroded armour (#653): the acid's own glow, so the bar segment ties to the tower that corroded it. */
export const ARMOUR_CORRODED = PALETTE.acidGlow;

function flat(color: number): MeshStandardMaterial {
  return new MeshStandardMaterial({ color, flatShading: true, ...FINISHES.flat });
}

export const MATERIALS = {
  enemySkin: flat(PALETTE.enemySkin),
  enemyDark: flat(PALETTE.enemyDark),
  enemyAccent: flat(PALETTE.enemyAccent),
  // Merged models (merge.ts), coloured per vertex. Walkers morph and towers don't, so each gets its own instance and
  // each instance keeps one shader program.
  flatParts: new PartsMaterial(FINISHES.flat),
  towerParts: new FinishPartsMaterial(),
  // Terrain props and mountains (#287): instanced and merged per region, so one program serves thousands of props.
  terrainParts: new PartsMaterial(FINISHES.flat),
  // Unlit so bolts and the tower's core stay bright in shadow; ties projectile to its tower.
  energy: new MeshBasicMaterial({ color: PALETTE.energy }),
  upgradeFlash: new MeshBasicMaterial({ color: PALETTE.upgradeFlash }),
  // The acid shot (#652): unlit like `energy`, in the acid tower's glow, so the drop ties to its tower.
  acid: new MeshBasicMaterial({ color: PALETTE.acidGlow }),
  // Armour plates (#652): the armour itself, so `ARMOUR_STEEL`; lit so they flicker as they tumble.
  armourPlate: new MeshStandardMaterial({ color: ARMOUR_STEEL, flatShading: true, ...FINISHES.metal }),
  // Slag shed with the plates: dark iron, so the break reads as metal, never as the enemy coming apart.
  slag: flat(PALETTE.towerDark),
  // The glint when armour gives out: near-white steel, cooler than the hit's white and nothing like the death's orange.
  armourGlint: new MeshBasicMaterial({ color: PALETTE.armourGlint }),
  // Unlit: indicators (health bar backing, build-site marker) read the same in sun and shadow.
  unlitParts: new MeshBasicMaterial({ vertexColors: true }),
  // Instanced enemies and their bars (#370): the same looks, dithering by the per-instance spawn fade (dither.ts).
  // Own instances, never the ones above: their programs differ, and createModel's enemies still use those.
  instancedEnemyParts: new DitherPartsMaterial(FINISHES.flat),
  instancedEnemyShadow: new DitherDepthMaterial(),
  instancedHealthBacking: new DitherBasicMaterial({ vertexColors: true }),
  // White, so the fill shows its instanceColor (the health colour) as is.
  instancedHealthFill: new DitherBasicMaterial(),
} as const;

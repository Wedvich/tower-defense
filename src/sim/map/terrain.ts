import type { TerrainKind } from './types.ts';

/** What a terrain kind allows, and the char a `RegionDef` writes it as. */
export type TerrainType = { readonly char: string; readonly buildable: boolean; readonly walkable: boolean };

/** Every terrain kind, in the order `GameMap.terrain`'s indexes refer to. A new kind goes at the end, and in `TERRAIN`. */
export const TERRAIN_KINDS = ['grass', 'forest', 'mountain'] as const;

/** Forest and mountain block building and walking. `walkable` is what pathfinding will read once walls exist. */
export const TERRAIN = {
  grass: { char: '.', buildable: true, walkable: true },
  forest: { char: 'f', buildable: false, walkable: false },
  mountain: { char: '^', buildable: false, walkable: false },
} as const satisfies { readonly [K in TerrainKind]: TerrainType };

/** The terrain index a `RegionDef` char stands for, or undefined for an unknown char. */
export function terrainIndexOf(char: string): number | undefined {
  const index = TERRAIN_KINDS.findIndex((kind) => TERRAIN[kind].char === char);
  return index === -1 ? undefined : index;
}

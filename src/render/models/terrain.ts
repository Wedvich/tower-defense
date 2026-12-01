import { PALETTE } from './palette.ts';

/**
 * How render plumbing colours the ground chunks (design #262 §6). Owner: artist.
 *
 * - `ground`: the base colour per terrain kind, under any props or mountains on the tile.
 * - `dirt`: lane tiles, replacing `terrain.path`.
 * - `grassJitter`: how far each grass tile's lightness may stray, as a fraction (0.04 = ±4%), from a hash of its
 *   coordinates. Breaks up a field of identical tiles; small enough that the grid stays the strongest line.
 * - `grid`: the tile grid on buildable tiles, colour and opacity, drawn over the ground.
 */
export const TERRAIN_LOOK = {
  ground: {
    grass: PALETTE.grass,
    forest: PALETTE.forestFloor,
    mountain: PALETTE.mountainFloor,
  },
  dirt: PALETTE.path,
  grassJitter: 0.04,
  grid: { color: PALETTE.grid, opacity: 0.15 },
} as const;

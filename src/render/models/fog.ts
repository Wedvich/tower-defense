/**
 * The fog's look (rendering.md, "Fog is flat scene geometry over locked ground"). Render plumbing's fog meshes, their
 * shader and `fogCover` read it and keep no colours or widths of their own. Set for the reworked fog (#540).
 */
import { PALETTE } from './palette.ts';

export const FOG_LOOK = {
  // Full fog over locked tiles: cool blue-grey a step above the background, so the map's edge reads but nothing pops.
  color: 0x1c2230,
  // Width in tiles of the fade from clear to full fog, on the unlocked side of the border: locked ground is full fog.
  gradientWidth: 0.5,
  marker: {
    // Hue of the glow where hidden enemies walk: enemy red, so it reads as hostile, not as gold or a selection.
    color: PALETTE.enemySkin,
    // How far the glow lifts the fog towards `color` at its peak (0–1): faint, only "something is there".
    strength: 0.25,
  },
} as const;

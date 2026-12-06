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
    // Hue of the dot over each enemy hidden in the fog: enemy red, so it reads as hostile, not as gold or a selection.
    color: PALETTE.enemySkin,
    // The dot's diameter in tiles. Placeholder set by plumbing (#573) for art to restyle.
    size: 0.3,
  },
} as const;

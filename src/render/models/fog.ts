/**
 * The fog's look (ARCHITECTURE.md, "Fog is one screen-space post-pass"). Render plumbing's fog pass reads it and keeps
 * no colours of its own. First values, set before the pass draws anything (#447); tuned from screenshots once it does.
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

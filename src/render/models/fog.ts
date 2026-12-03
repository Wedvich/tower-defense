/**
 * The fog's look (ARCHITECTURE.md, "Fog is one screen-space post-pass"). Render plumbing's fog pass reads it and keeps
 * no colours of its own. First values, set before the pass draws anything (#447); tuned from screenshots once it does.
 */
import { PALETTE } from './palette.ts';

export const FOG_LOOK = {
  // Full fog over locked tiles: cool blue-grey a step above the background, so the map's edge reads but nothing pops.
  color: 0x1c2230,
  // How far shapes above the ground lift towards white in full fog (0–1): just enough to make out mountains and trees.
  silhouetteLift: 0.12,
  // Width in tiles of the fade from clear to full fog, on the locked side of the border.
  gradientWidth: 2,
  marker: {
    // Hue of the glow where hidden enemies walk: enemy red, so it reads as hostile, not as gold or a selection.
    color: PALETTE.enemySkin,
    // How far the glow lifts the fog towards `color` at its peak (0–1): faint, only "something is there".
    strength: 0.25,
  },
} as const;

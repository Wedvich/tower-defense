/**
 * How long a new lane is announced, in real seconds: the HUD's "A new lane opens from …" line and the minimap's pulse
 * on its road (#595). Long enough to read at ×4. Its own module, free of the HUD's SVG icons, so e2e specs can import it.
 */
export const LANE_OPENED_SECONDS = 5;

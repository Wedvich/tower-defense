/**
 * Viewport for specs whose subject isn't layout (#352). Under software WebGL the game renders every frame, paused or
 * not, and every Playwright round trip waits behind one; at the default 1280×720 on the big map that frame is
 * expensive. 768 px is the narrowest width the HUD supports (`MIN_SUPPORTED_WIDTH` in hud-pause-layout.spec.ts) and
 * 432 keeps 16:9, so the camera frames the same start core, scaled: 36% of the pixels. Layout specs keep their widths.
 */
export const CHEAP_VIEWPORT = { width: 768, height: 432 } as const;

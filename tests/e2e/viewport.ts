/**
 * Default viewport for every spec (#399), set in playwright.config.ts. Under software WebGL the game renders every
 * frame, paused or not, and every Playwright round trip waits behind about 2.5 of them; a frame costs more the more
 * pixels it draws (#352). 768 px is the narrowest width the HUD supports (`MIN_SUPPORTED_WIDTH` in
 * hud-pause-layout.spec.ts) and 432 keeps 16:9, so the camera frames the same start core, scaled: 36% of the pixels.
 */
export const DEFAULT_VIEWPORT = { width: 768, height: 432 } as const;

/**
 * For specs whose screenshots are the review evidence for how the scene looks (effects, world text, selection
 * visuals): Martin reviews them at the size the game is played at, not the cheap default. Layout specs set their own.
 */
export const REVIEW_VIEWPORT = { width: 1280, height: 720 } as const;

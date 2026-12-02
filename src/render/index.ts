/**
 * Public API of the renderer (Three.js, orthographic isometric camera).
 *
 * Reads the world every frame and draws it. Never writes to the world.
 * Owner: gameplay dev (plumbing); artist owns models/ and effects/.
 * See docs/ARCHITECTURE.md, "Rendering".
 */
export { createRenderer, type Renderer } from './renderer.ts';
export type { ClientPoint, Pick } from './pick.ts';
export type { Overlay } from './overlay.ts';
export type { View } from './camera.ts';
export type { RenderFrame } from './worldView.ts';

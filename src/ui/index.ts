/**
 * Public API of the HTML/CSS overlay.
 *
 * Reads the simulation through selectors and events; changes it only by
 * enqueueing commands. Owner: UI dev. See docs/ARCHITECTURE.md, "Commands,
 * events and selectors".
 */
export { createHud, type HudOptions, type HudView } from './hud.ts';
export { createInput, type InputController, type InputOptions, type InputView, type PickResult } from './input.ts';

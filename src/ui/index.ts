/**
 * Public API of the HTML/CSS overlay.
 *
 * Reads the simulation only through selectors; changes it only by sending
 * commands. Receives no events. Owner: UI dev. See docs/ARCHITECTURE.md, "Commands,
 * events and selectors".
 */
export { createHud, type HudOptions, type HudView } from './hud.ts';
export { createInput, type InputController, type InputOptions, type InputView, type PickResult } from './input.ts';

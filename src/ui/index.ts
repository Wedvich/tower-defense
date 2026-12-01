/**
 * Public API of the HTML/CSS overlay.
 *
 * Reads the simulation only through selectors; changes it only by sending
 * commands. Today it receives no events; the HUD reads selectors. Owner: UI dev.
 * See docs/ARCHITECTURE.md, "Commands, events and selectors".
 */
export { createHud, type BuildControls, type HudOptions, type HudView } from './hud.ts';
export { createInput, type InputController, type InputOptions, type InputView, type PickResult } from './input.ts';
export { createSelectionPanel, type SelectionPanelView } from './selection-panel.ts';

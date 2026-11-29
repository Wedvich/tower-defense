/**
 * Entry point. Wires the simulation, renderer and UI together and owns the
 * fixed-timestep driver. See docs/ARCHITECTURE.md, "The tick".
 *
 * The walking-skeleton issue fills this in.
 */
import './ui/styles.css';

const gameRoot = document.querySelector<HTMLElement>('#game');
const uiRoot = document.querySelector<HTMLElement>('#ui');

if (!gameRoot || !uiRoot) {
  throw new Error('index.html must contain #game and #ui elements');
}

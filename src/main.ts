/**
 * Entry point. Wires the simulation, renderer and UI together and drives the
 * clock. No game rules here. See docs/ARCHITECTURE.md, "The tick".
 */
import './ui/styles.css';
import { installDebugApi } from './debug.ts';
import { createFixedStepDriver } from './driver.ts';
import { createRenderer } from './render/index.ts';
import { createWorld, enqueueCommand, selectHud, setupGame } from './sim/index.ts';
import { createHud } from './ui/index.ts';

const gameRoot = document.querySelector<HTMLElement>('#game');
const uiRoot = document.querySelector<HTMLElement>('#ui');

if (!gameRoot || !uiRoot) {
  throw new Error('index.html must contain #game and #ui elements');
}

const params = new URLSearchParams(window.location.search);
const seed = parseSeed(params.get('seed')) ?? Math.floor(Math.random() * 2 ** 32);
console.info(`Seed ${seed} (replay with ?seed=${seed})`);

const world = createWorld({ seed });
setupGame(world);

const renderer = createRenderer(gameRoot);
const hud = createHud(uiRoot, (command) => enqueueCommand(world, command));
const driver = createFixedStepDriver(world);

if (params.get('debug') === '1') installDebugApi(world);

let last: number | undefined;
function frame(now: number): void {
  const realSeconds = last === undefined ? 0 : (now - last) / 1000;
  last = now;
  // Events go to UI and render once they have consumers (sounds, effects, floating numbers).
  const { alpha } = driver.frame(realSeconds);
  renderer.render(world, alpha);
  hud.update(selectHud(world));
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

function parseSeed(value: string | null): number | undefined {
  if (value === null || !/^\d+$/.test(value)) return undefined;
  const seed = Number(value);
  return seed < 2 ** 32 ? seed : undefined;
}

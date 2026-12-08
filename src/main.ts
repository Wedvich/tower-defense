/**
 * Entry point. Wires the simulation, renderer and UI together and drives the
 * clock. No game rules here. See docs/ARCHITECTURE.md, "The tick".
 */
import './ui/styles.css';
import { defaultView, type CameraHolder } from './cameraHolder.ts';
import { installDebugApi } from './debug.ts';
import { CAMERA_PITCH } from './render/camera.ts';
import { createRenderer } from './render/index.ts';
import { createGameSession } from './session.ts';
import {
  enqueueCommand,
  selectBuild,
  selectHud,
  selectPlacement,
  selectSelection,
  type Command,
  type Point,
} from './sim/index.ts';
import {
  createCameraController,
  createHud,
  createInput,
  createMinimap,
  createRegionPanel,
  createSelectionPanel,
} from './ui/index.ts';

const gameRoot = document.querySelector<HTMLElement>('#game');
const uiRoot = document.querySelector<HTMLElement>('#ui');

if (!gameRoot || !uiRoot) {
  throw new Error('index.html must contain #game and #ui elements');
}

const params = new URLSearchParams(window.location.search);
const fixedSeed = parseSeed(params.get('seed'));

// Renderer, HUD and debug hook all read `session.world` on every use, so restart rebinds them.
const session = createGameSession({
  chooseSeed() {
    const seed = fixedSeed ?? Math.floor(Math.random() * 2 ** 32);
    console.info(`Seed ${seed} (replay with ?seed=${seed})`);
    return seed;
  },
});

const renderer = createRenderer(gameRoot);
const send = (command: Command): void => enqueueCommand(session.world, command);
// A restart keeps the view: every world has the same map. `satisfies` fails the build if the UI's controller drifts
// from the `CameraHolder` the frame loop and the debug hook use.
const groundAt = (x: number, y: number): Point | null => renderer.groundAt(x, y);
const viewport = (): DOMRect => renderer.canvas.getBoundingClientRect();
const camera = createCameraController({
  world: () => session.world,
  groundAt,
  viewport,
  home: defaultView(session.world),
}) satisfies CameraHolder;
const regionPanel = createRegionPanel(uiRoot, send);
const input = createInput(renderer.canvas, {
  send,
  pick: (x, y) => renderer.pick(x, y),
  camera,
  showRegion: (region) => regionPanel.show(region),
});
const hud = createHud(uiRoot, { send, restart: () => session.restart(), build: (kind, tower) => input.startPlacement(kind, tower) });
const selectionPanel = createSelectionPanel(uiRoot, send);
const minimap = createMinimap(uiRoot, { groundAt, viewport, lookAt: (point) => camera.lookAt(point), pitch: CAMERA_PITCH });
const canPlaceMine = (tile: Point): boolean => selectPlacement(session.world, tile, 'mine').ok;

/** Resolvers waiting for the next drawn frame (the debug hook's `lookAt`). */
let afterDraw: (() => void)[] = [];
const nextFrame = (): Promise<void> =>
  new Promise((resolve) => {
    afterDraw.push(resolve);
  });

if (params.get('debug') === '1') {
  installDebugApi(session, {
    project: (x, y) => renderer.project(x, y),
    siteMarkers: () => renderer.siteMarkers(),
    camera,
    nextFrame,
  });
}

let last: number | undefined;
function frame(now: number): void {
  const realSeconds = last === undefined ? 0 : (now - last) / 1000;
  last = now;
  const realTime = now / 1000;
  const { alpha, events } = session.frame(realSeconds);
  const overlay = {
    ...input.update(session.world),
    placing: input.placing,
    region: regionPanel.region,
    rangePreview: selectionPanel.rangePreview,
  };
  camera.update(realSeconds);
  renderer.render(session.world, { alpha, events, overlay, view: camera.view(), realTime });
  const drawn = afterDraw;
  afterDraw = [];
  for (const resolve of drawn) resolve();
  // After render, so the view outline's `groundAt` sees this frame's camera.
  minimap.update(session.world, { events, realTime });
  const hudView = selectHud(session.world);
  const mineCost = selectBuild(session.world, 'mine').cost;
  hud.update(
    hudView,
    {
      placing: input.placing,
      costs: { tower: selectBuild(session.world, 'tower').cost, mine: mineCost },
      towers: { basic: selectBuild(session.world, 'tower', 'basic'), acid: selectBuild(session.world, 'tower', 'acid') },
    },
    events,
  );
  selectionPanel.update(selectSelection(session.world), { gold: hudView.gold, cost: mineCost, canPlace: canPlaceMine });
  regionPanel.update(session.world, { gold: hudView.gold, events });
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

function parseSeed(value: string | null): number | undefined {
  if (value === null || !/^\d+$/.test(value)) return undefined;
  const seed = Number(value);
  return seed < 2 ** 32 ? seed : undefined;
}

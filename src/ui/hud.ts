import {
  GAME_SPEEDS,
  TICK_RATE,
  type BuildKind,
  type Command,
  type GameEvent,
  type Hud,
  type Point,
  type VolcanoView,
} from '../sim/index.ts';
import { createBuildMenu, type BuildControls } from './build-menu.ts';
import { createCost } from './cost.ts';
import { createRateMeter } from './rate-meter.ts';
import { isTextEntry } from './text-entry.ts';

export type { BuildControls } from './build-menu.ts';

const PAUSE_LABEL = { paused: 'Resume', running: 'Pause' } as const;
const NEXT_WAVE_KEY = 'n';
/** How long "A new lane opens from …" stays up, in real seconds: long enough to read at ×4. */
export const LANE_OPENED_SECONDS = 5;

export interface HudView {
  /**
   * Call once per frame; touches the DOM only when something changed.
   * Without `build` the build menu keeps what they last showed: callers without them need not pass it.
   * `events` are the frame's sim events: a `volcanoErupted` among them flashes the volcano meter, and a `laneOpened`
   * shows which side the new lane comes from for `LANE_OPENED_SECONDS`.
   */
  update(hud: Hud, build?: BuildControls, events?: readonly GameEvent[]): void;
  /** Removes the window key listener for N. */
  dispose(): void;
}

export interface HudOptions {
  readonly send: (command: Command) => void;
  /** Starts a fresh game. Not a command: restart replaces the world instead of changing it. */
  readonly restart: () => void;
  /** Enters placement mode for `kind`. Without it the HUD has no build menu. */
  readonly build?: (kind: BuildKind) => void;
  /**
   * Real milliseconds for the FPS/UPS readout and the new-lane line's lifetime; Time is game time from `Hud.tick`.
   * Defaults to `performance.now`.
   */
  readonly now?: () => number;
}

/**
 * Full-width top bar: time, volcano meter, kills, eruptions and gold readouts and the pause, speed and restart buttons on the left, then the Build menu,
 * then the wave readout with its Next wave button; FPS/UPS readout on the right. Under the bar, outside it so its layout never moves, the wave the
 * next lane opens in and, for a few seconds after one opens, the side it comes from. N calls the next wave. Never touches the world.
 */
export function createHud(
  root: HTMLElement,
  { send, restart, build, now = () => performance.now() }: HudOptions,
): HudView {
  const bar = document.createElement('div');
  bar.className = 'top-bar ui-interactive';
  bar.setAttribute('data-testid', 'top-bar');

  const panel = document.createElement('div');
  panel.className = 'hud';

  const time = createStat('Time', 'hud-time');

  const volcano = createVolcanoMeter();
  const kills = createStat('Kills', 'hud-kills');
  const eruptions = createStat('Eruptions', 'hud-eruptions');
  const goldAmount = createCost('gold');
  // The coin is the label: the word too would cost the bar width it has little of (QA on #404). Its alt still says gold.
  const gold = createStat(null, 'hud-gold', goldAmount.element);

  const pause = createButton(() => send({ type: 'togglePause' }));
  pause.className = 'hud-pause';
  pause.setAttribute('data-testid', 'hud-pause');
  // Hidden sizers in styles.css reserve the widest label, so toggling doesn't shift the buttons after it.
  pause.dataset.sizerA = PAUSE_LABEL.running;
  pause.dataset.sizerB = PAUSE_LABEL.paused;

  const speeds = GAME_SPEEDS.map((speed) => {
    const button = createButton(() => send({ type: 'setSpeed', speed }));
    button.textContent = `×${speed}`;
    button.setAttribute('aria-label', `Speed ${speed}`);
    return { speed, button };
  });

  const speedGroup = document.createElement('div');
  speedGroup.className = 'hud-speeds';
  speedGroup.setAttribute('role', 'group');
  speedGroup.setAttribute('aria-label', 'Game speed');
  speedGroup.append(...speeds.map(({ button }) => button));

  const restartButton = createButton(restart);
  restartButton.textContent = 'Restart';
  restartButton.setAttribute('data-testid', 'hud-restart');

  const buildMenu = build ? createBuildMenu(build) : null;

  // Own bar item after Build, so below 1024px it wraps to the readout line instead of pushing Build off the edge.
  const waves = document.createElement('div');
  waves.className = 'hud hud-waves';
  waves.setAttribute('data-testid', 'hud-waves');
  const wave = createStat('Wave', 'hud-wave');
  const waveStatus = document.createElement('span');
  waveStatus.className = 'hud-wave-status';
  waveStatus.setAttribute('data-testid', 'hud-wave-status');
  // Sizer reserves a two-digit countdown (tabular digits), the widest status, so the button never moves as it ticks or the phase changes.
  waveStatus.dataset.sizerA = waveStatusText({ wavePhase: 'break', breakSecondsLeft: 99 });
  // Disabled rather than hidden while a wave spawns, so the bar doesn't reflow twice a wave.
  const nextWave = createButton(() => send({ type: 'callWave' }));
  nextWave.textContent = 'Next wave';
  nextWave.title = 'Start the next wave now (N)';
  nextWave.setAttribute('aria-keyshortcuts', 'N');
  nextWave.setAttribute('data-testid', 'hud-next-wave');
  nextWave.disabled = true;
  waves.append(wave.element, waveStatus, nextWave);

  panel.append(time.element, volcano.element, kills.element, eruptions.element, gold.element, pause, speedGroup, restartButton);
  // Separate group from the panel: the bar's flex layout pushes it to the right end.
  const perf = document.createElement('div');
  perf.className = 'perf';
  perf.setAttribute('data-testid', 'perf');
  const fps = createStat('FPS', 'perf-fps');
  const ups = createStat('UPS', 'perf-ups');
  fps.value.textContent = '–';
  ups.value.textContent = '–';
  perf.append(fps.element, ups.element);
  const meter = createRateMeter();

  bar.append(panel);
  if (buildMenu) bar.append(buildMenu.element);
  bar.append(waves, perf);

  const nextLane = createLaneLine('hud-next-lane');
  const laneOpened = createLaneLine('hud-lane-opened');
  // Announced once as it appears; the next-lane line is always there to read.
  laneOpened.setAttribute('role', 'status');
  const top = document.createElement('div');
  top.className = 'hud-top';
  top.append(bar, nextLane, laneOpened);
  root.append(top);
  /** Real time, in ms, at which the new-lane line hides. */
  let laneOpenedUntil = 0;

  let shown: Hud | undefined;
  const listeners = new AbortController();
  window.addEventListener(
    'keydown',
    (event) => {
      if (event.key.toLowerCase() !== NEXT_WAVE_KEY || event.repeat) return;
      if (event.ctrlKey || event.metaKey || event.altKey || isTextEntry(event.target)) return;
      if (!shown?.canCallWave) return;
      event.preventDefault();
      send({ type: 'callWave' });
    },
    { signal: listeners.signal },
  );
  return {
    update(hud, controls, events = []) {
      const nowMs = now();
      setText(time.value, formatElapsed(Math.floor(hud.tick / TICK_RATE)));
      volcano.update(hud.volcano, events.some((event) => event.type === 'volcanoErupted'));
      if (hud.kills !== shown?.kills) kills.value.textContent = String(hud.kills);
      setText(eruptions.value, String(hud.volcano.eruptions));
      if (hud.paused !== shown?.paused) pause.textContent = hud.paused ? PAUSE_LABEL.paused : PAUSE_LABEL.running;
      if (hud.speed !== shown?.speed) {
        for (const { speed, button } of speeds) button.setAttribute('aria-pressed', String(speed === hud.speed));
      }
      goldAmount.set(hud.gold);
      setText(wave.value, hud.wave > 0 ? String(hud.wave) : '–');
      setText(waveStatus, waveStatusText(hud));
      if (hud.canCallWave !== shown?.canCallWave) nextWave.disabled = !hud.canCallWave;
      // Tick running backwards is a restart, from the button or the debug hook: a menu left open would offer the old game.
      const restarted = shown !== undefined && hud.tick < shown.tick;
      if (restarted) buildMenu?.close();
      setLaneLine(nextLane, hud.nextLaneWave === null ? null : `New lane at wave ${hud.nextLaneWave}`);
      const opened = events.findLast((event) => event.type === 'laneOpened');
      if (opened !== undefined) {
        setLaneLine(laneOpened, laneOpenedText(opened, hud.volcano.crater));
        laneOpenedUntil = nowMs + LANE_OPENED_SECONDS * 1000;
      } else if (restarted || nowMs >= laneOpenedUntil) {
        setLaneLine(laneOpened, null);
      }
      if (controls) buildMenu?.update(hud.gold, controls);
      shown = hud;

      const rates = meter.sample(nowMs, hud.tick);
      if (!rates) return;
      setText(fps.value, String(rates.fps));
      setText(ups.value, String(rates.ups));
    },
    dispose() {
      listeners.abort();
    },
  };
}

/** Writes only on a visible change: these run every frame. */
function setText(element: HTMLElement, text: string): void {
  if (element.textContent !== text) element.textContent = text;
}

/** A line under the bar, hidden while it has nothing to say. */
function createLaneLine(testId: string): HTMLElement {
  const line = document.createElement('div');
  line.className = `hud-lane-line ${testId}`;
  line.setAttribute('data-testid', testId);
  line.hidden = true;
  return line;
}

/** Shows `text` in `line`, or hides it on null. */
function setLaneLine(line: HTMLElement, text: string | null): void {
  const hidden = text === null;
  if (line.hidden !== hidden) line.hidden = hidden;
  setText(line, text ?? '');
}

export type Side = 'north' | 'east' | 'south' | 'west';

/** The side of `centre` that `point` lies on, by the larger offset; +y is south. A diagonal counts as north or south. */
export function sideOf(point: Point, centre: Point): Side {
  const dx = point.x - centre.x;
  const dy = point.y - centre.y;
  if (Math.abs(dx) > Math.abs(dy)) return dx > 0 ? 'east' : 'west';
  return dy > 0 ? 'south' : 'north';
}

/** The side is the spawn's against the crater; a map without one has no centre to name a side by. */
function laneOpenedText(spawn: Point, crater: Point | null): string {
  return crater === null ? 'A new lane opens' : `A new lane opens from the ${sideOf(spawn, crater)}`;
}

/** Whole game seconds, rounded up, so it reads 1 s until the wave starts rather than 0 s for most of the last second. */
function waveStatusText({ wavePhase, breakSecondsLeft }: Pick<Hud, 'wavePhase' | 'breakSecondsLeft'>): string {
  return wavePhase === 'break' ? `Next wave in ${Math.ceil(breakSecondsLeft)} s` : 'Spawning';
}

/** `mm:ss`; minutes keep counting past 59. */
function formatElapsed(seconds: number): string {
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${pad(Math.floor(seconds / 60))}:${pad(seconds % 60)}`;
}

interface VolcanoMeter {
  readonly element: HTMLElement;
  update(view: VolcanoView, erupted: boolean): void;
}

/**
 * "Volcano 7 / 20" with a thin bar at fill / threshold. The bar shows the fill the sim reports, so after an eruption it drops to the
 * carried-over excess, not to 0.
 */
function createVolcanoMeter(): VolcanoMeter {
  const text = document.createElement('span');
  const value = document.createElement('span');
  const stat = createStat('Volcano', 'hud-volcano', value);
  const track = document.createElement('span');
  track.className = 'hud-volcano-bar';
  // The text already says it; the bar is decoration for screen readers.
  track.setAttribute('aria-hidden', 'true');
  const bar = document.createElement('span');
  bar.className = 'hud-volcano-fill';
  bar.setAttribute('data-testid', 'hud-volcano-bar');
  track.append(bar);
  // Bar inside the value, so CSS can lay it under the text; the value's text stays the bare "7 / 20".
  value.append(text, track);
  // Flash restarts on each eruption by swapping between two identical keyframes: a new animation-name restarts it without a forced reflow.
  stat.element.addEventListener('animationend', () => stat.element.removeAttribute('data-flash'));

  return {
    element: stat.element,
    update({ fill, threshold }, erupted) {
      setText(text, `${fill} / ${threshold}`);
      const width = `${(Math.min(fill / threshold, 1) * 100).toFixed(1)}%`;
      if (bar.style.width !== width) bar.style.width = width;
      if (!erupted) return;
      stat.element.dataset.flash = stat.element.dataset.flash === 'a' ? 'b' : 'a';
    },
  };
}

interface Stat {
  readonly element: HTMLElement;
  readonly value: HTMLElement;
}

/** The gold counter passes its cost span as `value`, with no label: its coin labels it. */
function createStat(label: string | null, testId: string, value: HTMLElement = document.createElement('span')): Stat {
  const element = document.createElement('span');
  // Test id doubles as a class, so styles.css can size each value to its own range.
  element.className = `hud-stat ${testId}`;

  if (label !== null) {
    const name = document.createElement('span');
    name.className = 'hud-stat-label';
    name.textContent = label;
    element.append(name);
  }

  value.classList.add('hud-stat-value');
  value.setAttribute('data-testid', testId);

  element.append(value);
  return { element, value };
}

function createButton(onClick: () => void): HTMLButtonElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.addEventListener('click', onClick);
  return button;
}

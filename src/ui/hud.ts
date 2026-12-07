import {
  GAME_SPEEDS,
  TICK_RATE,
  type BuildKind,
  type Command,
  type GameEvent,
  type Hud,
  type Point,
  type TowerTypeName,
  type VolcanoView,
} from '../sim/index.ts';
import { createBuildMenu, type BuildControls } from './build-menu.ts';
import { createCost } from './cost.ts';
import { LANE_OPENED_SECONDS } from './lane-opened.ts';
import { createRateMeter } from './rate-meter.ts';
import { isTextEntry } from './text-entry.ts';

export type { BuildControls } from './build-menu.ts';

const PAUSE_LABEL = { paused: 'Resume', running: 'Pause' } as const;
const NEXT_WAVE_KEY = 'n';
/** Widest counts the status sizers reserve: the break is 10 s, and a wave's enemies stay under 1000 for many waves yet. */
const SIZER_BREAK_SECONDS = 99;
const SIZER_ENEMIES_LEFT = 999;
/** Two digits: a call pays at most 1 gold per second of the 10 s break. */
const SIZER_CALL_REWARD = 99;
const NEXT_WAVE_LABEL = 'Next wave';
/**
 * Readout's cap, so its widest text is three digits, the 3ch styles.css reserves (#627). Real play stays under it: FPS is bound by the
 * display's refresh, UPS by 60 × 4 speed; only the debug hook's big steps go past.
 */
const RATE_SHOWN_MAX = 999;

export interface HudView {
  /**
   * Call once per frame; touches the DOM only when something changed.
   * Without `build` the build menu keeps what they last showed: callers without them need not pass it.
   * `events` are the frame's sim events: a `volcanoErupted` among them flashes the volcano meter, a `laneOpened`
   * shows which side the new lane comes from for `LANE_OPENED_SECONDS`, and a `waveCalled` that paid gold shows "+N" by the gold readout.
   */
  update(hud: Hud, build?: BuildControls, events?: readonly GameEvent[]): void;
  /** Removes the window key listener for N. */
  dispose(): void;
}

export interface HudOptions {
  readonly send: (command: Command) => void;
  /** Starts a fresh game. Not a command: restart replaces the world instead of changing it. */
  readonly restart: () => void;
  /** Enters placement mode for `kind`, and for a tower, its type (`tower`, default basic). Without it the HUD has no build menu. */
  readonly build?: (kind: BuildKind, tower?: TowerTypeName) => void;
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
  const goldGain = createGoldGain();
  gold.element.append(goldGain.element);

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
  // Sizers reserve the widest countdown and count (tabular digits), so the button never moves as they tick or the phase changes.
  waveStatus.dataset.sizerA = waveStatusText({ wavePhase: 'break', breakSecondsLeft: SIZER_BREAK_SECONDS, enemiesLeft: 0 });
  waveStatus.dataset.sizerB = waveStatusText({ wavePhase: 'spawning', breakSecondsLeft: 0, enemiesLeft: SIZER_ENEMIES_LEFT });
  // Disabled rather than hidden while a wave spawns, so the bar doesn't reflow twice a wave.
  const nextWave = createButton(() => send({ type: 'callWave' }));
  nextWave.className = 'hud-next-wave';
  // Sizer reserves the label with a two-digit reward (styles.css adds the coin's width), so the reward coming and going moves nothing.
  nextWave.dataset.sizerA = `${NEXT_WAVE_LABEL} +${SIZER_CALL_REWARD}`;
  // One grid item for label and reward, beside the sizer.
  const nextWaveContent = document.createElement('span');
  nextWaveContent.textContent = NEXT_WAVE_LABEL;
  nextWave.append(nextWaveContent);
  nextWave.title = 'Start the next wave now (N)';
  nextWave.setAttribute('aria-keyshortcuts', 'N');
  nextWave.setAttribute('data-testid', 'hud-next-wave');
  nextWave.disabled = true;
  // In the button, so the reward reads as what pressing it pays; out of the tree at 0, so the button's text is then just its label.
  const reward = document.createElement('span');
  reward.className = 'hud-next-wave-reward';
  reward.setAttribute('data-testid', 'hud-next-wave-reward');
  const rewardAmount = createCost('gold');
  reward.append(' +', rewardAmount.element);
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
      const called = events.findLast((event) => event.type === 'waveCalled' && event.gold > 0);
      if (called?.type === 'waveCalled') goldGain.show(called.gold);
      setText(wave.value, hud.wave > 0 ? String(hud.wave) : '–');
      setText(waveStatus, waveStatusText(hud));
      if (hud.canCallWave !== shown?.canCallWave) nextWave.disabled = !hud.canCallWave;
      rewardAmount.set(hud.callReward);
      const showReward = hud.callReward > 0;
      if (showReward !== reward.isConnected) {
        if (showReward) nextWaveContent.append(reward);
        else reward.remove();
      }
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
      setText(fps.value, String(Math.min(rates.fps, RATE_SHOWN_MAX)));
      setText(ups.value, String(Math.min(rates.ups, RATE_SHOWN_MAX)));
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

/**
 * Where each map side shows on screen, as the player names it (#595). Depends on render's fixed view yaw (`CAMERA_YAW`
 * in src/render/camera.ts, 45°: map north-west straight up), which UI can't import; a camera turn must update these.
 */
const SIDE_ON_SCREEN = {
  north: 'top right',
  east: 'bottom right',
  south: 'bottom left',
  west: 'top left',
} as const satisfies Record<Side, string>;

/** The side is the spawn's against the crater; a map without one has no centre to name a side by. */
function laneOpenedText(spawn: Point, crater: Point | null): string {
  return crater === null ? 'A new lane opens' : `A new lane opens from the ${SIDE_ON_SCREEN[sideOf(spawn, crater)]}`;
}

/**
 * The break's countdown, or while a wave spawns or its enemies are still out, how many are left.
 * Whole game seconds, rounded up, so it reads 1 s until the wave starts rather than 0 s for most of the last second.
 */
function waveStatusText({
  wavePhase,
  breakSecondsLeft,
  enemiesLeft,
}: Pick<Hud, 'wavePhase' | 'breakSecondsLeft' | 'enemiesLeft'>): string {
  return wavePhase === 'break' ? `Next wave in ${Math.ceil(breakSecondsLeft)} s` : `Enemies left: ${enemiesLeft}`;
}

interface GoldGain {
  readonly element: HTMLElement;
  show(gold: number): void;
}

/**
 * "+N" that rises and fades under the gold readout, out of flow so the bar never moves. Hidden from screen readers: the
 * readout's own number already changes. Restarts on each gain by swapping two identical keyframes, like the volcano flash.
 */
function createGoldGain(): GoldGain {
  const element = document.createElement('span');
  element.className = 'hud-gold-gain';
  element.setAttribute('data-testid', 'hud-gold-gain');
  element.setAttribute('aria-hidden', 'true');
  element.hidden = true;
  element.addEventListener('animationend', () => {
    element.hidden = true;
    element.removeAttribute('data-flash');
  });
  return {
    element,
    show(gold) {
      element.textContent = `+${gold}`;
      element.hidden = false;
      element.dataset.flash = element.dataset.flash === 'a' ? 'b' : 'a';
    },
  };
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

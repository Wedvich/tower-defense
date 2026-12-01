import { GAME_SPEEDS, TICK_RATE, type Command, type Hud } from '../sim/index.ts';
import { createRateMeter } from './rate-meter.ts';

const PAUSE_LABEL = { paused: 'Resume', running: 'Pause' } as const;

export interface HudView {
  /**
   * Call once per frame; touches the DOM only when something changed.
   * `placing` is `InputController.placing`; it defaults to false so callers without a Build button need not pass it.
   */
  update(hud: Hud, placing?: boolean): void;
}

export interface HudOptions {
  readonly send: (command: Command) => void;
  /** Starts a fresh game. Not a command: restart replaces the world instead of changing it. */
  readonly restart: () => void;
  /** Enters placement mode. Without it the HUD has no Build button. */
  readonly build?: () => void;
  /** Real milliseconds for the FPS/UPS readout; Time is game time from `Hud.tick`. Defaults to `performance.now`. */
  readonly now?: () => number;
}

/**
 * Full-width top bar: time, lives, kills, leaks and gold readouts and the pause, speed, build and restart buttons on the left;
 * FPS/UPS readout on the right. Never touches the world.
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

  const lives = createStat('Lives', 'hud-lives');
  const kills = createStat('Kills', 'hud-kills');
  const leaks = createStat('Leaks', 'hud-leaks');
  const gold = createStat('Gold', 'hud-gold');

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

  const buildButton = build ? createButton(build) : null;
  if (buildButton) {
    buildButton.setAttribute('data-testid', 'hud-build');
    buildButton.setAttribute('aria-pressed', 'false');
  }

  panel.append(time.element, lives.element, kills.element, leaks.element, gold.element, pause, speedGroup);
  if (buildButton) panel.append(buildButton);
  panel.append(restartButton);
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

  bar.append(panel, perf);
  root.append(bar);

  let shown: Hud | undefined;
  let shownPlacing: boolean | undefined;
  let shownAffordable: boolean | undefined;
  return {
    update(hud, placing = false) {
      setText(time.value, formatElapsed(Math.floor(hud.tick / TICK_RATE)));
      if (hud.lives !== shown?.lives) {
        lives.value.textContent = String(hud.lives);
        lives.element.classList.toggle('hud-stat-danger', hud.lives <= 0);
      }
      if (hud.kills !== shown?.kills) kills.value.textContent = String(hud.kills);
      if (hud.leaks !== shown?.leaks) leaks.value.textContent = String(hud.leaks);
      if (hud.paused !== shown?.paused) pause.textContent = hud.paused ? PAUSE_LABEL.paused : PAUSE_LABEL.running;
      if (hud.speed !== shown?.speed) {
        for (const { speed, button } of speeds) button.setAttribute('aria-pressed', String(speed === hud.speed));
      }
      if (hud.gold !== shown?.gold) gold.value.textContent = String(hud.gold);
      if (buildButton && hud.towerCost !== shown?.towerCost) buildButton.textContent = `Build · ${hud.towerCost}`;
      const affordable = hud.gold >= hud.towerCost;
      if (buildButton && (affordable !== shownAffordable || placing !== shownPlacing)) {
        buildButton.disabled = placing || !affordable;
        buildButton.setAttribute('aria-pressed', String(placing));
      }
      shown = hud;
      shownPlacing = placing;
      shownAffordable = affordable;

      const rates = meter.sample(now(), hud.tick);
      if (!rates) return;
      setText(fps.value, String(rates.fps));
      setText(ups.value, String(rates.ups));
    },
  };
}

/** Writes only on a visible change: these run every frame. */
function setText(element: HTMLElement, text: string): void {
  if (element.textContent !== text) element.textContent = text;
}

/** `mm:ss`; minutes keep counting past 59. */
function formatElapsed(seconds: number): string {
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${pad(Math.floor(seconds / 60))}:${pad(seconds % 60)}`;
}

interface Stat {
  readonly element: HTMLElement;
  readonly value: HTMLElement;
}

function createStat(label: string, testId: string): Stat {
  const element = document.createElement('span');
  // Test id doubles as a class, so styles.css can size each value to its own range.
  element.className = `hud-stat ${testId}`;

  const name = document.createElement('span');
  name.className = 'hud-stat-label';
  name.textContent = label;

  const value = document.createElement('span');
  value.className = 'hud-stat-value';
  value.setAttribute('data-testid', testId);

  element.append(name, value);
  return { element, value };
}

function createButton(onClick: () => void): HTMLButtonElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.addEventListener('click', onClick);
  return button;
}

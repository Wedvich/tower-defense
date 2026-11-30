import { GAME_SPEEDS, type Command, type Hud } from '../sim/index.ts';
import { createRateMeter } from './rate-meter.ts';

const PAUSE_LABEL = { paused: 'Resume', running: 'Pause' } as const;

export interface HudView {
  /** Call once per frame; touches the DOM only when something changed. */
  update(hud: Hud): void;
}

export interface HudOptions {
  readonly send: (command: Command) => void;
  /** Starts a fresh game. Not a command: restart replaces the world instead of changing it. */
  readonly restart: () => void;
  /** Milliseconds for the FPS/UPS readout. Defaults to `performance.now`. */
  readonly now?: () => number;
}

/** Tick, lives, kills and leaks readouts; pause, speed and restart buttons; FPS/UPS readout. Never touches the world. */
export function createHud(
  root: HTMLElement,
  { send, restart, now = () => performance.now() }: HudOptions,
): HudView {
  const panel = document.createElement('div');
  panel.className = 'hud ui-interactive';

  const tick = document.createElement('span');
  tick.className = 'hud-tick';
  tick.setAttribute('data-testid', 'hud-tick');

  const lives = createStat('Lives', 'hud-lives');
  const kills = createStat('Kills', 'hud-kills');
  const leaks = createStat('Leaks', 'hud-leaks');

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

  panel.append(tick, lives.element, kills.element, leaks.element, pause, speedGroup, restartButton);
  // Separate from the panel so it can sit in the opposite corner without changing the HUD's layout.
  const perf = document.createElement('div');
  perf.className = 'perf';
  perf.setAttribute('data-testid', 'perf');
  const fps = createStat('FPS', 'perf-fps');
  const ups = createStat('UPS', 'perf-ups');
  fps.value.textContent = '–';
  ups.value.textContent = '–';
  perf.append(fps.element, ups.element);
  const meter = createRateMeter(now);

  root.append(panel, perf);

  let shown: Hud | undefined;
  return {
    update(hud) {
      if (hud.tick !== shown?.tick) tick.textContent = `Tick ${hud.tick}`;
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
      shown = hud;

      const rates = meter.sample(hud.tick);
      if (!rates) return;
      fps.value.textContent = String(rates.fps);
      ups.value.textContent = String(rates.ups);
    },
  };
}

interface Stat {
  readonly element: HTMLElement;
  readonly value: HTMLElement;
}

function createStat(label: string, testId: string): Stat {
  const element = document.createElement('span');
  element.className = 'hud-stat';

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

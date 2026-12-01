import { GAME_SPEEDS, TICK_RATE, type BuildKind, type Command, type Hud } from '../sim/index.ts';
import { createRateMeter } from './rate-meter.ts';

const PAUSE_LABEL = { paused: 'Resume', running: 'Pause' } as const;

/** One button per kind, in this order. `hud-build` stays the tower's test id, as before there was a choice. */
const BUILD_BUTTONS = [
  { kind: 'tower', label: 'Tower', testId: 'hud-build' },
  { kind: 'mine', label: 'Gold mine', testId: 'hud-build-mine' },
] as const satisfies readonly { readonly kind: BuildKind; readonly label: string; readonly testId: string }[];

/** What the build buttons show; `main.ts` builds it each frame. */
export interface BuildControls {
  /** `InputController.placing`. */
  readonly placing: BuildKind | null;
  /** `selectBuild(world, kind).cost` for each kind. */
  readonly costs: { readonly [K in BuildKind]: number };
}

export interface HudView {
  /**
   * Call once per frame; touches the DOM only when something changed.
   * Without `build` the build buttons keep what they last showed: callers without them need not pass it.
   */
  update(hud: Hud, build?: BuildControls): void;
}

export interface HudOptions {
  readonly send: (command: Command) => void;
  /** Starts a fresh game. Not a command: restart replaces the world instead of changing it. */
  readonly restart: () => void;
  /** Enters placement mode for `kind`. Without it the HUD has no build buttons. */
  readonly build?: (kind: BuildKind) => void;
  /** Real milliseconds for the FPS/UPS readout; Time is game time from `Hud.tick`. Defaults to `performance.now`. */
  readonly now?: () => number;
}

/**
 * Full-width top bar: time, lives, kills, leaks and gold readouts and the pause, speed and restart buttons on the left, then the build buttons;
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

  const buildButtons = build
    ? BUILD_BUTTONS.map(({ kind, label, testId }) => {
        const button = createButton(() => build(kind));
        button.setAttribute('data-testid', testId);
        button.setAttribute('aria-pressed', 'false');
        button.disabled = true;
        button.textContent = label;
        return { kind, label, button };
      })
    : [];

  panel.append(time.element, lives.element, kills.element, leaks.element, gold.element, pause, speedGroup, restartButton);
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
  if (buildButtons.length > 0) bar.append(createBuildGroup(buildButtons.map(({ button }) => button)));
  bar.append(perf);
  root.append(bar);

  let shown: Hud | undefined;
  return {
    update(hud, controls) {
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
      if (controls) {
        for (const { kind, label, button } of buildButtons) {
          const cost = controls.costs[kind];
          const placing = controls.placing === kind;
          setText(button, `${label} · ${cost}`);
          // The kind being placed is pressed and disabled; the other stays enabled, if affordable, to switch to it.
          setDisabled(button, placing || hud.gold < cost);
          setAttribute(button, 'aria-pressed', String(placing));
        }
      }
      shown = hud;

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

/**
 * Own flex item in the bar, not part of the HUD group: on a narrow window it wraps to the second line, beside FPS/UPS,
 * instead of pushing Restart off the right edge.
 */
function createBuildGroup(buttons: readonly HTMLButtonElement[]): HTMLElement {
  const group = document.createElement('div');
  group.className = 'hud hud-builds';
  group.setAttribute('role', 'group');
  group.setAttribute('aria-label', 'Build');
  const label = document.createElement('span');
  label.className = 'hud-stat-label';
  label.setAttribute('aria-hidden', 'true');
  label.textContent = 'Build';
  group.append(label, ...buttons);
  return group;
}

function setDisabled(button: HTMLButtonElement, disabled: boolean): void {
  if (button.disabled !== disabled) button.disabled = disabled;
}

function setAttribute(element: HTMLElement, name: string, value: string): void {
  if (element.getAttribute(name) !== value) element.setAttribute(name, value);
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

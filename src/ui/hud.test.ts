// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createWorld, GAME_SPEEDS, selectHud, setupGame, type Command, type Hud } from '../sim/index.ts';
import { createHud, type HudView } from './hud.ts';

const base: Hud = { tick: 0, paused: false, speed: 1, lives: 20, kills: 0, leaks: 0 };

function byTestId(root: HTMLElement, id: string): HTMLElement {
  const element = root.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  if (!element) throw new Error(`No element with data-testid="${id}"`);
  return element;
}

describe('createHud', () => {
  let root: HTMLElement;
  let sent: Command[];
  const restart = vi.fn<() => void>();

  beforeEach(() => {
    document.body.replaceChildren();
    root = document.createElement('div');
    document.body.append(root);
    sent = [];
    restart.mockClear();
  });

  function mount(): HudView {
    return createHud(root, { send: (command) => sent.push(command), restart });
  }

  it('shows lives, kills and leaks from selectHud', () => {
    const world = createWorld({ seed: 1 });
    setupGame(world);
    const hud = selectHud(world);

    mount().update(hud);

    expect(byTestId(root, 'hud-lives').textContent).toBe(String(hud.lives));
    expect(byTestId(root, 'hud-kills').textContent).toBe(String(hud.kills));
    expect(byTestId(root, 'hud-leaks').textContent).toBe(String(hud.leaks));
  });

  it('shows negative lives unclamped and marks lives at or below zero', () => {
    const view = mount();
    const lives = byTestId(root, 'hud-lives');
    const isDanger = (): boolean => lives.parentElement?.classList.contains('hud-stat-danger') ?? false;

    view.update({ ...base, lives: 1 });
    expect(isDanger()).toBe(false);

    view.update({ ...base, lives: 0 });
    expect(lives.textContent).toBe('0');
    expect(isDanger()).toBe(true);

    view.update({ ...base, lives: -3, leaks: 23 });
    expect(lives.textContent).toBe('-3');
    expect(byTestId(root, 'hud-leaks').textContent).toBe('23');
    expect(isDanger()).toBe(true);

    // After a restart lives jump back up.
    view.update({ ...base, lives: 20 });
    expect(isDanger()).toBe(false);
  });

  it('touches the DOM only when a value changes', () => {
    const view = mount();
    view.update(base);

    const observer = new MutationObserver(() => undefined);
    observer.observe(root, { subtree: true, childList: true, characterData: true, attributes: true });

    view.update({ ...base });
    expect(observer.takeRecords()).toHaveLength(0);

    view.update({ ...base, kills: 1 });
    const kills = byTestId(root, 'hud-kills');
    const records = observer.takeRecords();
    observer.disconnect();
    expect(records.length).toBeGreaterThan(0);
    expect(records.every(({ target }) => target === kills || target.parentNode === kills)).toBe(true);
  });

  it('calls the restart callback from a keyboard-reachable button', () => {
    mount().update(base);
    const button = byTestId(root, 'hud-restart');

    expect(button).toBeInstanceOf(HTMLButtonElement);
    expect(button.textContent).toBe('Restart');
    expect(button.tabIndex).toBe(0);

    button.click();

    expect(restart).toHaveBeenCalledOnce();
    expect(sent).toEqual([]);
  });

  it('sends commands from the pause and speed buttons', () => {
    mount().update(base);
    const speed = GAME_SPEEDS[GAME_SPEEDS.length - 1];

    byTestId(root, 'hud-pause').click();
    root.querySelector<HTMLButtonElement>(`[aria-label="Speed ${speed}"]`)?.click();

    expect(sent).toEqual([{ type: 'togglePause' }, { type: 'setSpeed', speed }]);
  });
});

describe('Time and FPS/UPS readouts', () => {
  let root: HTMLElement;
  let time: number;
  let tick: number;
  let view: HudView;

  beforeEach(() => {
    document.body.replaceChildren();
    root = document.createElement('div');
    document.body.append(root);
    time = 0;
    tick = 0;
    view = createHud(root, { send: () => undefined, restart: () => undefined, now: () => time });
    view.update(base);
  });

  /** Draws `frames` frames at `fps`, running `ticksPerFrame` ticks before each. Returns each new UPS shown. */
  function play(frames: number, fps: number, ticksPerFrame: number, paused = false): string[] {
    const ups = byTestId(root, 'perf-ups');
    const shown: string[] = [];
    const start = time;
    for (let i = 1; i <= frames; i += 1) {
      // From the start, not accumulated: summing 1000/60 drifts below 500 ms after 30 frames.
      time = start + (i * 1000) / fps;
      tick += ticksPerFrame;
      const before = ups.textContent;
      view.update({ ...base, tick, paused });
      if (ups.textContent !== before) shown.push(ups.textContent);
    }
    return shown;
  }

  const readout = (): string => `${byTestId(root, 'perf-fps').textContent} ${byTestId(root, 'perf-ups').textContent}`;

  it('shows placeholders until the first measurement', () => {
    play(29, 60, 1);
    expect(readout()).toBe('– –');
  });

  it('measures frames and ticks per second at ×1 and ×4', () => {
    play(60, 60, 1);
    expect(readout()).toBe('60 60');

    play(120, 120, 2);
    expect(readout()).toBe('120 240');
  });

  it('reads 0 UPS while paused, once the last second has no ticks', () => {
    play(60, 60, 1);
    play(30, 60, 0, true);
    expect(readout()).toBe('60 30');

    play(30, 60, 0, true);
    expect(readout()).toBe('60 0');
  });

  it('counts ticks of the new game after a restart', () => {
    play(60, 60, 1);
    tick = 0; // restart; the next frame runs the new world's first tick
    play(60, 60, 1);
    expect(byTestId(root, 'perf-ups').textContent).toBe('60');
  });

  it('refreshes every half second, averaging the last second', () => {
    expect(play(29, 60, 1)).toEqual([]);
    expect(play(1, 60, 1)).toEqual(['60']);
    expect(play(60, 60, 3)).toEqual(['120', '180']);
  });

  it('starts over after a stall instead of averaging across it', () => {
    play(60, 60, 1);
    time += 5000; // tab hidden
    view.update({ ...base, tick });
    play(30, 60, 2);
    expect(readout()).toBe('60 120');
  });

  const elapsed = (): string | null => byTestId(root, 'hud-time').textContent;

  it('shows wall-clock time since load, ignoring speed and pause', () => {
    expect(elapsed()).toBe('00:00');

    play(60 * 59, 60, 4);
    expect(elapsed()).toBe('00:59');

    play(60 * 11, 60, 0, true);
    expect(elapsed()).toBe('01:10');
  });

  it.each([
    [0, '00:00'],
    [59, '00:59'],
    [60, '01:00'],
    [3599, '59:59'],
    [3600, '60:00'],
    [3665, '61:05'],
  ])('formats %i s as %s', (seconds, text) => {
    time += seconds * 1000 + 999;
    view.update({ ...base, tick: 1 });
    expect(elapsed()).toBe(text);
  });

  it('writes to the DOM only when a shown value changes', () => {
    const observer = new MutationObserver(() => undefined);
    observer.observe(root, { childList: true, characterData: true, subtree: true });

    play(60 * 3, 60, 1);
    // Setting textContent may record the removal and the insertion separately: count insertions only.
    const records = observer.takeRecords().filter((record) => record.addedNodes.length > 0);
    observer.disconnect();
    const count = (testId: string): number =>
      records.filter((record) => byTestId(root, testId).contains(record.target)).length;
    // One write per new second; FPS and UPS once, then unchanged at 60 for the other five refreshes.
    expect(count('hud-time')).toBe(3);
    expect(count('perf-fps')).toBe(1);
    expect(count('perf-ups')).toBe(1);
  });

  it('starts over when the tick drops, as on a debug-hook restart', () => {
    play(600, 60, 1);
    expect(elapsed()).toBe('00:10');

    tick = 0;
    play(1, 60, 1);
    expect(elapsed()).toBe('00:00');
    play(60, 60, 1);
    expect(elapsed()).toBe('00:01');
  });

  it('starts over on the Restart button, even at tick 0', () => {
    play(600, 60, 0, true);
    expect(elapsed()).toBe('00:10');

    byTestId(root, 'hud-restart').click();
    play(1, 60, 0, true);
    expect(elapsed()).toBe('00:00');
  });
});

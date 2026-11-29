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

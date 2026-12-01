// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createWorld,
  GAME_SPEEDS,
  selectBuild,
  selectHud,
  setupGame,
  TICK_RATE,
  type BuildKind,
  type Command,
  type Hud,
} from '../sim/index.ts';
import { createHud, type BuildControls, type HudView } from './hud.ts';

const base: Hud = { tick: 0, paused: false, speed: 1, lives: 20, kills: 0, leaks: 0, gold: 50, towerCost: 50, towersLeft: 1 };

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

  it('shows lives, kills, leaks and gold from selectHud', () => {
    const world = createWorld({ seed: 1 });
    setupGame(world);
    const hud = selectHud(world);

    mount().update(hud);

    expect(byTestId(root, 'hud-lives').textContent).toBe(String(hud.lives));
    expect(byTestId(root, 'hud-kills').textContent).toBe(String(hud.kills));
    expect(byTestId(root, 'hud-leaks').textContent).toBe(String(hud.leaks));
    expect(byTestId(root, 'hud-gold').textContent).toBe(String(hud.gold));
  });

  it('updates gold on the frame it changes, touching only the gold value', () => {
    const view = mount();
    view.update(base);
    const gold = byTestId(root, 'hud-gold');
    expect(gold.parentElement?.classList.contains('hud-gold')).toBe(true);

    const observer = new MutationObserver(() => undefined);
    observer.observe(root, { subtree: true, childList: true, characterData: true, attributes: true });
    view.update({ ...base, gold: 58, tick: 1 });
    const records = observer.takeRecords();
    observer.disconnect();

    expect(gold.textContent).toBe('58');
    expect(records.length).toBeGreaterThan(0);
    expect(records.every(({ target }) => target === gold || target.parentNode === gold)).toBe(true);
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

  it('puts stats, buttons and the FPS/UPS readout in one interactive top bar, readout last', () => {
    createHud(root, { send: () => undefined, restart: () => undefined, build: () => undefined }).update(base);

    expect(root.children).toHaveLength(1);
    const bar = byTestId(root, 'top-bar');
    expect(bar.parentElement).toBe(root);
    expect(bar.classList.contains('ui-interactive')).toBe(true);

    const [hud, builds, perf, ...rest] = bar.children;
    expect(rest).toHaveLength(0);
    expect(perf).toBe(byTestId(root, 'perf'));
    expect(hud?.classList.contains('hud')).toBe(true);
    const testIds = (element: Element | undefined): (string | null)[] =>
      [...(element?.querySelectorAll('[data-testid]') ?? [])].map((el) => el.getAttribute('data-testid'));
    expect(testIds(hud)).toEqual(['hud-time', 'hud-lives', 'hud-kills', 'hud-leaks', 'hud-gold', 'hud-pause', 'hud-restart']);
    // Own bar item, so on a narrow window it wraps to the second line instead of pushing Restart off the edge.
    expect(testIds(builds)).toEqual(['hud-build-menu', 'hud-build', 'hud-build-mine']);
    expect(perf?.querySelector('[data-testid="perf-fps"]')).not.toBeNull();
    expect(perf?.querySelector('[data-testid="perf-ups"]')).not.toBeNull();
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

describe('Build menu', () => {
  let root: HTMLElement;
  const build = vi.fn<(kind: BuildKind) => void>();
  const idle: BuildControls = { placing: null, costs: { tower: 50, mine: 25 } };

  beforeEach(() => {
    document.body.replaceChildren();
    root = document.createElement('div');
    document.body.append(root);
    build.mockClear();
  });

  function button(testId: string): HTMLButtonElement {
    const element = byTestId(root, testId);
    if (!(element instanceof HTMLButtonElement)) throw new Error(`${testId} is not a button`);
    return element;
  }

  interface Mounted {
    readonly view: HudView;
    readonly trigger: HTMLButtonElement;
    readonly menu: HTMLElement;
    readonly tower: HTMLButtonElement;
    readonly mine: HTMLButtonElement;
  }

  function mount(): Mounted {
    const view = createHud(root, { send: () => undefined, restart: () => undefined, build });
    view.update(base, idle);
    const tower = button('hud-build');
    const menu = tower.parentElement;
    if (!menu) throw new Error('item without menu');
    return { view, trigger: button('hud-build-menu'), menu, tower, mine: button('hud-build-mine') };
  }

  const key = (target: HTMLElement, name: string): boolean =>
    target.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true }));
  const isOpen = ({ trigger, menu }: Mounted): boolean => {
    expect(trigger.getAttribute('aria-expanded')).toBe(String(!menu.hidden));
    return !menu.hidden;
  };

  it('is one menu button over a closed menu of a tower and a gold mine, each with its cost from selectBuild', () => {
    const world = createWorld({ seed: 1 });
    setupGame(world);
    const costs = { tower: selectBuild(world, 'tower').cost, mine: selectBuild(world, 'mine').cost };
    const mounted = mount();
    const { view, trigger, menu, tower, mine } = mounted;
    view.update(selectHud(world), { placing: null, costs });

    expect(trigger.textContent).toBe('Build ▾');
    expect(trigger.getAttribute('aria-haspopup')).toBe('menu');
    expect(trigger.getAttribute('aria-controls')).toBe(menu.id);
    expect(trigger.closest('.ui-interactive')).not.toBeNull();
    expect(isOpen(mounted)).toBe(false);
    expect(menu.getAttribute('role')).toBe('menu');
    expect(mine.parentElement).toBe(menu);
    for (const item of [tower, mine]) expect(item.getAttribute('role')).toBe('menuitem');
    expect(tower.textContent).toBe(`Tower · ${costs.tower}`);
    expect(mine.textContent).toBe(`Gold mine · ${costs.mine}`);

    view.update(base, { placing: null, costs: { tower: 75, mine: 30 } });
    expect(tower.textContent).toBe('Tower · 75');
    expect(mine.textContent).toBe('Gold mine · 30');
  });

  it('opens on click, starts placement of the picked kind and closes', () => {
    const mounted = mount();
    const { trigger, tower, mine } = mounted;

    trigger.click();
    expect(isOpen(mounted)).toBe(true);
    expect(document.activeElement).toBe(tower);
    mine.click();
    expect(build.mock.calls).toEqual([['mine']]);
    expect(isOpen(mounted)).toBe(false);

    trigger.click();
    trigger.click();
    expect(isOpen(mounted)).toBe(false);
    expect(build).toHaveBeenCalledOnce();
  });

  it('opens from the keyboard on the first enabled item, moves with the arrows, and Escape returns focus without cancelling placement', () => {
    const mounted = mount();
    const { view, trigger, tower, mine } = mounted;
    view.update({ ...base, gold: 30 }, idle);

    for (const name of ['Enter', ' ', 'ArrowDown']) {
      trigger.focus();
      expect(key(trigger, name)).toBe(false);
      expect(isOpen(mounted)).toBe(true);
      // Tower costs 50: skipped.
      expect(document.activeElement).toBe(mine);

      const escapes = vi.fn<() => void>();
      window.addEventListener('keydown', escapes, { once: true });
      key(mine, 'Escape');
      window.removeEventListener('keydown', escapes);
      expect(escapes).not.toHaveBeenCalled();
      expect(isOpen(mounted)).toBe(false);
      expect(document.activeElement).toBe(trigger);
    }

    view.update(base, idle);
    key(trigger, 'ArrowDown');
    expect(document.activeElement).toBe(tower);
    key(tower, 'ArrowDown');
    expect(document.activeElement).toBe(mine);
    key(mine, 'ArrowDown');
    expect(document.activeElement).toBe(tower);
    key(tower, 'ArrowUp');
    expect(document.activeElement).toBe(mine);
    mine.click();
    expect(build.mock.calls).toEqual([['mine']]);
  });

  it('closes when focus leaves it, including out of the page, but not when it moves inside it', () => {
    const mounted = mount();
    const { trigger, tower, mine } = mounted;
    const focusout = (from: HTMLElement, to: HTMLElement | null): boolean =>
      from.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: to }));

    trigger.click();
    focusout(tower, mine);
    focusout(mine, trigger);
    expect(isOpen(mounted)).toBe(true);
    // Tab from the bar's last tab stop: focus goes to the browser, with no relatedTarget.
    focusout(tower, null);
    expect(isOpen(mounted)).toBe(false);

    trigger.click();
    focusout(tower, document.body);
    expect(isOpen(mounted)).toBe(false);
  });

  it('closes on Shift+Tab from an item and returns focus to the trigger', () => {
    const mounted = mount();
    const { trigger, tower, mine } = mounted;

    trigger.click();
    key(tower, 'ArrowDown');
    expect(document.activeElement).toBe(mine);
    const shiftTab = new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true });
    expect(mine.dispatchEvent(shiftTab)).toBe(false);
    expect(isOpen(mounted)).toBe(false);
    expect(document.activeElement).toBe(trigger);
  });

  it('keeps focus in the menu on a click on its padding', () => {
    const { trigger, menu } = mount();
    trigger.click();
    expect(menu.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))).toBe(false);
  });

  it('leaves Escape to the ghost while closed', () => {
    const { trigger } = mount();
    const escapes = vi.fn<() => void>();
    window.addEventListener('keydown', escapes, { once: true });
    key(trigger, 'Escape');
    expect(escapes).toHaveBeenCalledOnce();
  });

  it('closes on a pointer down outside it, and on restart', () => {
    const mounted = mount();
    const { view, trigger, tower } = mounted;

    trigger.click();
    tower.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    expect(isOpen(mounted)).toBe(true);
    document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    expect(isOpen(mounted)).toBe(false);

    view.update({ ...base, tick: 600 }, idle);
    trigger.click();
    view.update({ ...base, tick: 0 }, idle);
    expect(isOpen(mounted)).toBe(false);
  });

  it('marks the trigger and the item while a kind is being placed, and clears both after', () => {
    const { view, trigger, tower, mine } = mount();
    expect(trigger.hasAttribute('data-placing')).toBe(false);

    view.update(base, { ...idle, placing: 'mine' });
    expect(trigger.getAttribute('data-placing')).toBe('mine');
    expect(trigger.disabled).toBe(false);
    expect(mine.classList.contains('hud-build-item-placing')).toBe(true);
    expect(tower.classList.contains('hud-build-item-placing')).toBe(false);

    view.update(base, { ...idle, placing: 'tower' });
    expect(trigger.getAttribute('data-placing')).toBe('tower');

    view.update(base, idle);
    expect(trigger.hasAttribute('data-placing')).toBe(false);
    expect(tower.classList.contains('hud-build-item-placing')).toBe(false);
  });

  it('disables each item while gold is below its own cost, never the trigger', () => {
    const { view, trigger, tower, mine } = mount();

    view.update({ ...base, gold: 24 }, idle);
    expect([trigger.disabled, tower.disabled, mine.disabled]).toEqual([false, true, true]);

    view.update({ ...base, gold: 25 }, idle);
    expect([tower.disabled, mine.disabled]).toEqual([true, false]);

    view.update({ ...base, gold: 50 }, idle);
    expect([tower.disabled, mine.disabled]).toEqual([false, false]);
  });

  it('touches the menu only when affordability or placing changes, not on every gold change', () => {
    const { view, trigger, menu } = mount();
    const observer = new MutationObserver(() => undefined);
    for (const element of [trigger, menu]) {
      observer.observe(element, { subtree: true, childList: true, characterData: true, attributes: true });
    }

    view.update({ ...base, gold: 90 }, idle);
    view.update({ ...base, gold: 95 }, { ...idle, costs: { ...idle.costs } });
    expect(observer.takeRecords()).toHaveLength(0);

    view.update({ ...base, gold: 95 }, { ...idle, placing: 'tower' });
    expect(observer.takeRecords().length).toBeGreaterThan(0);
    observer.disconnect();
  });

  it('starts with every item disabled until the first build state arrives', () => {
    createHud(root, { send: () => undefined, restart: () => undefined, build }).update(base);
    expect(button('hud-build').disabled).toBe(true);
    expect(button('hud-build-mine').disabled).toBe(true);
  });

  it('is left out when no build callback is given', () => {
    createHud(root, { send: () => undefined, restart: () => undefined }).update(base, idle);
    expect(root.querySelector('[data-testid="hud-build-menu"]')).toBeNull();
    expect(root.querySelector('[data-testid="hud-build"]')).toBeNull();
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

  it('shows game time at ×1', () => {
    expect(elapsed()).toBe('00:00');

    play(60 * 59, 60, 1);
    expect(elapsed()).toBe('00:59');
    play(60, 60, 1);
    expect(elapsed()).toBe('01:00');
  });

  it('runs four shown seconds per real second at ×4', () => {
    play(60 * 15, 60, 4);
    expect(elapsed()).toBe('01:00');
    play(15, 60, 4);
    expect(elapsed()).toBe('01:01');
  });

  it('stands still while paused', () => {
    play(60 * 10, 60, 1);
    play(60 * 30, 60, 0, true);
    expect(elapsed()).toBe('00:10');
  });

  it.each([
    [0, '00:00'],
    [59, '00:59'],
    [60, '01:00'],
    [3599, '59:59'],
    [3600, '60:00'],
    [3665, '61:05'],
  ])('formats %i s as %s', (seconds, text) => {
    view.update({ ...base, tick: seconds * TICK_RATE + TICK_RATE - 1 });
    expect(elapsed()).toBe(text);
  });

  it('writes to the DOM only when a shown value changes', () => {
    const observer = new MutationObserver(() => undefined);
    observer.observe(root, { childList: true, characterData: true, subtree: true });

    play(60 * 3, 60, 1);
    // Setting textContent may record the removal and the insertion separately: count insertions only.
    const insertions = (): MutationRecord[] => observer.takeRecords().filter((record) => record.addedNodes.length > 0);
    const count = (records: MutationRecord[], testId: string): number =>
      records.filter((record) => byTestId(root, testId).contains(record.target)).length;
    const atOne = insertions();
    // One write per new second; FPS and UPS once, then unchanged at 60 for the other five refreshes.
    expect(count(atOne, 'hud-time')).toBe(3);
    expect(count(atOne, 'perf-fps')).toBe(1);
    expect(count(atOne, 'perf-ups')).toBe(1);

    play(60, 60, 4);
    const atFour = insertions();
    observer.disconnect();
    expect(count(atFour, 'hud-time')).toBe(4);
  });

  it('shows 00:00 as soon as the tick drops to 0, as on a restart from the button or the debug hook', () => {
    play(600, 60, 1);
    expect(elapsed()).toBe('00:10');

    tick = 0;
    view.update({ ...base, tick });
    expect(elapsed()).toBe('00:00');
    play(60, 60, 1);
    expect(elapsed()).toBe('00:01');
  });
});

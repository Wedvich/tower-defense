// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createWorld,
  enqueueCommand,
  selectEvents,
  GAME_SPEEDS,
  selectBuild,
  selectHud,
  setupGame,
  step,
  TICK_RATE,
  type BuildKind,
  type BuildView,
  type Command,
  type GameEvent,
  type Hud,
  type Point,
  type TowerTypeName,
} from '../sim/index.ts';
import goldIcon from '../../assets/icons/resource-gold.svg?url';
import { createHud, sideOf, type BuildControls, type HudView } from './hud.ts';
import { LANE_OPENED_SECONDS } from './lane-opened.ts';

const base: Hud = {
  tick: 0,
  paused: false,
  speed: 1,
  kills: 0,
  leaks: 0,
  volcano: { crater: null, fill: 0, threshold: 20, eruptions: 0 },
  gold: 50,
  towerCost: 50,
  towersLeft: 1,
  wave: 0,
  wavePhase: 'spawning',
  breakSecondsLeft: 0,
  canCallWave: false,
  callReward: 0,
  enemiesLeft: 0,
  lanesLive: 1,
  nextLaneWave: 6,
};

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

  it('shows the volcano meter, kills, eruptions and gold from selectHud', () => {
    const world = createWorld({ seed: 1 });
    setupGame(world);
    const hud = selectHud(world);

    mount().update(hud);

    expect(byTestId(root, 'hud-volcano').textContent).toBe(`${hud.volcano.fill} / ${hud.volcano.threshold}`);
    expect(byTestId(root, 'hud-volcano').parentElement?.querySelector('.hud-stat-label')?.textContent).toBe('Volcano');
    expect(byTestId(root, 'hud-kills').textContent).toBe(String(hud.kills));
    expect(byTestId(root, 'hud-eruptions').textContent).toBe(String(hud.volcano.eruptions));
    expect(byTestId(root, 'hud-eruptions').parentElement?.querySelector('.hud-stat-label')?.textContent).toBe('Eruptions');
    // Lives and Leaks are gone from the bar: the meter replaces lives (#438).
    expect(root.querySelector('[data-testid="hud-lives"], [data-testid="hud-leaks"]')).toBeNull();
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

  it('labels the gold counter with the coin alone, keeping its text the bare amount', () => {
    const view = mount();
    view.update(base);
    const gold = byTestId(root, 'hud-gold');
    const icon = gold.firstChild;

    // No "Gold" word: the coin is the label, which keeps Build on the bar's first line at 768px.
    expect(gold.parentElement?.textContent).toBe('50');
    expect(gold.parentElement?.querySelector('.hud-stat-label')).toBeNull();
    expect(icon).toBeInstanceOf(HTMLImageElement);
    if (!(icon instanceof HTMLImageElement)) return;
    expect(icon.alt).toBe('gold');
    expect(icon.getAttribute('src')).toBe(goldIcon);
    expect(gold.textContent).toBe('50');
    view.update({ ...base, gold: 1234, tick: 1 });
    expect(gold.textContent).toBe('1234');
    expect(gold.firstChild).toBe(icon);
  });

  describe('volcano meter', () => {
    const volcano = (fill: number, threshold: number, eruptions: number): Hud => ({
      ...base,
      volcano: { crater: null, fill, threshold, eruptions },
    });
    const erupted = (eruption: number, threshold: number): GameEvent => ({
      type: 'volcanoErupted',
      eruption,
      threshold,
      x: 0,
      y: 0,
      tick: 0,
    });

    it('shows fill / threshold with the bar at that fraction', () => {
      const view = mount();
      const text = byTestId(root, 'hud-volcano');
      const bar = byTestId(root, 'hud-volcano-bar');

      view.update(volcano(0, 20, 0));
      expect(text.textContent).toBe('0 / 20');
      expect(bar.style.width).toBe('0.0%');

      view.update(volcano(7, 20, 0));
      expect(text.textContent).toBe('7 / 20');
      expect(bar.style.width).toBe('35.0%');

      view.update(volcano(19, 20, 0));
      expect(bar.style.width).toBe('95.0%');
    });

    it('flashes on volcanoErupted and drops the bar to the carried-over fill', () => {
      const view = mount();
      const stat = byTestId(root, 'hud-volcano').parentElement;
      const bar = byTestId(root, 'hud-volcano-bar');
      view.update(volcano(19, 20, 0));
      expect(stat?.dataset.flash).toBeUndefined();

      // A brute (2) at 19 erupts and carries 1 over into the next threshold, 25.
      view.update(volcano(1, 25, 1), undefined, [erupted(1, 20)]);
      expect(byTestId(root, 'hud-volcano').textContent).toBe('1 / 25');
      expect(bar.style.width).toBe('4.0%');
      expect(byTestId(root, 'hud-eruptions').textContent).toBe('1');
      expect(stat?.dataset.flash).toBe('a');

      // Frames without the event leave the running flash alone; its animationend clears it.
      view.update(volcano(2, 25, 1), undefined, [{ type: 'pauseChanged', paused: false, tick: 1 }]);
      expect(stat?.dataset.flash).toBe('a');
      stat?.dispatchEvent(new Event('animationend'));
      expect(stat?.dataset.flash).toBeUndefined();
    });

    it('restarts the flash for a second eruption while the first still runs', () => {
      const view = mount();
      const stat = byTestId(root, 'hud-volcano').parentElement;

      view.update(volcano(0, 25, 1), undefined, [erupted(1, 20)]);
      expect(stat?.dataset.flash).toBe('a');
      // A swap of keyframes, not the same value again, so the animation starts over.
      view.update(volcano(0, 31, 2), undefined, [erupted(2, 25)]);
      expect(stat?.dataset.flash).toBe('b');
    });

    it('does not flash when the meter resets on restart', () => {
      const view = mount();
      const stat = byTestId(root, 'hud-volcano').parentElement;
      view.update(volcano(12, 31, 2));

      view.update(volcano(0, 20, 0));
      expect(byTestId(root, 'hud-volcano').textContent).toBe('0 / 20');
      expect(byTestId(root, 'hud-eruptions').textContent).toBe('0');
      expect(stat?.dataset.flash).toBeUndefined();
    });
  });

  it('puts stats, buttons and the FPS/UPS readout in one interactive top bar, readout last, and the lane lines under it', () => {
    createHud(root, { send: () => undefined, restart: () => undefined, build: () => undefined }).update(base);

    expect(root.children).toHaveLength(1);
    const bar = byTestId(root, 'top-bar');
    // The lane lines sit outside the bar, so showing one never moves anything in it.
    expect([...(root.firstElementChild?.children ?? [])]).toEqual([
      bar,
      byTestId(root, 'hud-next-lane'),
      byTestId(root, 'hud-lane-opened'),
    ]);
    expect(bar.classList.contains('ui-interactive')).toBe(true);
    expect(byTestId(root, 'hud-next-lane').classList.contains('ui-interactive')).toBe(false);
    expect(byTestId(root, 'hud-lane-opened').classList.contains('ui-interactive')).toBe(false);

    const [hud, builds, waves, perf, ...rest] = bar.children;
    expect(rest).toHaveLength(0);
    expect(perf).toBe(byTestId(root, 'perf'));
    expect(hud?.classList.contains('hud')).toBe(true);
    const testIds = (element: Element | undefined): (string | null)[] =>
      [...(element?.querySelectorAll('[data-testid]') ?? [])].map((el) => el.getAttribute('data-testid'));
    expect(testIds(hud)).toEqual([
      'hud-time',
      'hud-volcano',
      'hud-volcano-bar',
      'hud-kills',
      'hud-eruptions',
      'hud-gold',
      'hud-gold-gain',
      'hud-pause',
      'hud-restart',
    ]);
    // Own bar item, so on a narrow window it wraps to the second line instead of pushing Restart off the edge.
    expect(testIds(builds)).toEqual(['hud-build-menu', 'hud-build', 'hud-build-acid', 'hud-build-mine']);
    // Also its own item, after Build: below 1024px it wraps to the readout line.
    expect(waves).toBe(byTestId(root, 'hud-waves'));
    expect(testIds(waves)).toEqual(['hud-wave', 'hud-wave-status', 'hud-next-wave']);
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

describe('Wave readout', () => {
  let root: HTMLElement;
  let sent: Command[];
  let views: HudView[];
  const brk: Hud = { ...base, tick: 900, wave: 1, wavePhase: 'break', breakSecondsLeft: 7, canCallWave: true };

  beforeEach(() => {
    document.body.replaceChildren();
    root = document.createElement('div');
    document.body.append(root);
    sent = [];
    views = [];
  });

  afterEach(() => {
    for (const view of views) view.dispose();
  });

  function mount(): HudView {
    const view = createHud(root, { send: (command) => sent.push(command), restart: () => undefined });
    views.push(view);
    return view;
  }

  function nextWave(): HTMLButtonElement {
    const element = byTestId(root, 'hud-next-wave');
    if (!(element instanceof HTMLButtonElement)) throw new Error('hud-next-wave is not a button');
    return element;
  }

  const status = (): string | null => byTestId(root, 'hud-wave-status').textContent;

  function press(key: string, init: KeyboardEventInit = {}, target: EventTarget = window): void {
    target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init }));
  }

  it('shows the wave from selectHud, and a dash before the first spawn', () => {
    const world = createWorld({ seed: 1 });
    setupGame(world);
    const view = mount();

    view.update(selectHud(world));
    expect(byTestId(root, 'hud-wave').textContent).toBe('–');

    view.update({ ...base, tick: 1, wave: 1 });
    expect(byTestId(root, 'hud-wave').textContent).toBe('1');
    view.update({ ...base, tick: 2000, wave: 12 });
    expect(byTestId(root, 'hud-wave').textContent).toBe('12');
  });

  it('counts the break down in whole game seconds, rounded up', () => {
    const view = mount();

    view.update({ ...brk, breakSecondsLeft: 10 });
    expect(status()).toBe('Next wave in 10 s');
    view.update({ ...brk, breakSecondsLeft: 6.5 });
    expect(status()).toBe('Next wave in 7 s');
    view.update({ ...brk, breakSecondsLeft: 1 / 60 });
    expect(status()).toBe('Next wave in 1 s');
  });

  it('disables the button while a wave spawns and enables it in a break', () => {
    const view = mount();

    view.update({ ...base, enemiesLeft: 6 });
    expect(status()).toBe('Enemies left: 6');
    expect(nextWave().disabled).toBe(true);

    view.update(brk);
    expect(nextWave().disabled).toBe(false);

    // Last tick of the break: the wave is already due, so calling it would do nothing.
    view.update({ ...brk, breakSecondsLeft: 1 / 60, canCallWave: false });
    expect(nextWave().disabled).toBe(true);

    view.update({ ...brk, wave: 2, wavePhase: 'spawning', breakSecondsLeft: 0, canCallWave: false, enemiesLeft: 8 });
    expect(status()).toBe('Enemies left: 8');
    expect(nextWave().disabled).toBe(true);
  });

  it('sends callWave from the button, and the sim starts the next wave on the next tick', () => {
    const world = createWorld({ seed: 1 });
    setupGame(world);
    const view = mount();
    while (selectHud(world).wavePhase !== 'break') step(world);
    view.update(selectHud(world));

    nextWave().click();
    expect(sent).toEqual([{ type: 'callWave' }]);

    for (const command of sent) enqueueCommand(world, command);
    step(world);
    expect(selectHud(world)).toMatchObject({ wave: 2, wavePhase: 'spawning', canCallWave: false });
  });

  it('sends callWave on N in a break, but not while spawning, on a repeat, with a modifier, or when typing', () => {
    const view = mount();
    view.update(base);
    press('n');
    expect(sent).toEqual([]);

    view.update(brk);
    press('n');
    press('N', { shiftKey: true });
    expect(sent).toEqual([{ type: 'callWave' }, { type: 'callWave' }]);

    sent.length = 0;
    press('n', { repeat: true });
    press('n', { metaKey: true });
    press('n', { ctrlKey: true });
    press('n', { altKey: true });
    const field = document.createElement('input');
    document.body.append(field);
    press('n', {}, field);
    expect(sent).toEqual([]);
  });

  it('counts the enemies left while a wave is out, down to the break', () => {
    const view = mount();
    const out: Hud = { ...base, tick: 600, wave: 1, enemiesLeft: 6 };

    view.update(out);
    expect(status()).toBe('Enemies left: 6');
    view.update({ ...out, enemiesLeft: 1, canCallWave: true, callReward: 10 });
    expect(status()).toBe('Enemies left: 1');
    view.update({ ...brk, breakSecondsLeft: 10 });
    expect(status()).toBe('Next wave in 10 s');
  });

  it('shows what calling the wave pays on the button, and nothing at 0', () => {
    const view = mount();
    const reward = (): Element | null => root.querySelector('[data-testid="hud-next-wave-reward"]');

    view.update(base);
    expect(nextWave().textContent).toBe('Next wave');
    expect(reward()).toBeNull();

    view.update({ ...brk, callReward: 7 });
    expect(nextWave().textContent).toBe('Next wave +7');
    expect(reward()?.querySelector('.cost img')?.getAttribute('alt')).toBe('gold');

    view.update({ ...brk, callReward: 10 });
    expect(nextWave().textContent).toBe('Next wave +10');

    view.update({ ...brk, breakSecondsLeft: 0.5, callReward: 0 });
    expect(nextWave().textContent).toBe('Next wave');
    expect(reward()).toBeNull();
  });

  it('shows "+N" by the gold readout when a call pays, and not when it pays nothing', () => {
    const view = mount();
    const gain = byTestId(root, 'hud-gold-gain');
    const called = (gold: number): GameEvent => ({ type: 'waveCalled', wave: 2, gold, tick: 900 });

    view.update(brk, undefined, [called(0)]);
    expect(gain.hidden).toBe(true);

    view.update(brk, undefined, [called(10)]);
    expect(gain.hidden).toBe(false);
    expect(gain.textContent).toBe('+10');
    expect(gain.getAttribute('aria-hidden')).toBe('true');
    const flash = gain.dataset.flash;

    // A second gain restarts the animation on the other keyframes.
    view.update(brk, undefined, [called(4)]);
    expect(gain.textContent).toBe('+4');
    expect(gain.dataset.flash).not.toBe(flash);

    gain.dispatchEvent(new Event('animationend'));
    expect(gain.hidden).toBe(true);
  });

  it('builds the reward from the sim: callReward after the last spawn, the same gold on waveCalled', () => {
    const world = createWorld({ seed: 1 });
    setupGame(world);
    const view = mount();
    while (!selectHud(world).canCallWave) step(world);
    const hud = selectHud(world);
    expect(hud.callReward).toBeGreaterThan(0);
    view.update(hud);
    expect(nextWave().textContent).toBe(`Next wave +${hud.callReward}`);

    nextWave().click();
    for (const command of sent) enqueueCommand(world, command);
    step(world);
    view.update(selectHud(world), undefined, selectEvents(world));
    expect(byTestId(root, 'hud-gold-gain').textContent).toBe(`+${hud.callReward}`);
  });

  it('stops listening for N once disposed', () => {
    const view = mount();
    view.update(brk);
    view.dispose();

    press('n');
    expect(sent).toEqual([]);
  });

  it('touches the readout only when a shown value changes', () => {
    const view = mount();
    view.update({ ...brk, breakSecondsLeft: 7 });

    const observer = new MutationObserver(() => undefined);
    observer.observe(root, { subtree: true, childList: true, characterData: true, attributes: true });
    view.update({ ...brk, breakSecondsLeft: 6.99 });
    expect(observer.takeRecords()).toHaveLength(0);

    view.update({ ...brk, breakSecondsLeft: 5.99 });
    const records = observer.takeRecords();
    observer.disconnect();
    const shown = byTestId(root, 'hud-wave-status');
    expect(records.length).toBeGreaterThan(0);
    expect(records.every(({ target }) => target === shown || target.parentNode === shown)).toBe(true);
  });
});

describe('Build menu', () => {
  let root: HTMLElement;
  const build = vi.fn<(kind: BuildKind, tower?: TowerTypeName) => void>();
  const fresh = createWorld({ seed: 1 });
  setupGame(fresh);
  /** A tower type's build view with `cost`; acid is dearer than basic here, so tests can tell their affordability apart. */
  const towerView = (tower: TowerTypeName, cost: number, unlocked = true): BuildView => ({
    ...selectBuild(fresh, 'tower', tower),
    cost,
    unlocked,
  });
  const idle: BuildControls = {
    placing: null,
    costs: { tower: 50, mine: 25 },
    towers: { basic: towerView('basic', 50), acid: towerView('acid', 60) },
  };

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
    readonly acid: HTMLButtonElement;
    readonly mine: HTMLButtonElement;
  }

  function mount(): Mounted {
    const view = createHud(root, { send: () => undefined, restart: () => undefined, build });
    view.update(base, idle);
    const tower = button('hud-build');
    const menu = tower.parentElement;
    if (!menu) throw new Error('item without menu');
    return { view, trigger: button('hud-build-menu'), menu, tower, acid: button('hud-build-acid'), mine: button('hud-build-mine') };
  }

  const itemName = (item: HTMLElement): string | null | undefined => item.querySelector('.hud-build-item-name')?.textContent;
  const itemNote = (item: HTMLElement): string | null | undefined => item.querySelector('.hud-build-item-note')?.textContent;
  const key = (target: HTMLElement, name: string): boolean =>
    target.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true }));
  const isOpen = ({ trigger, menu }: Mounted): boolean => {
    expect(trigger.getAttribute('aria-expanded')).toBe(String(!menu.hidden));
    return !menu.hidden;
  };

  it('is one menu button over a closed menu of the tower types and a gold mine, each with its cost from selectBuild', () => {
    const world = createWorld({ seed: 1 });
    setupGame(world);
    const costs = { tower: selectBuild(world, 'tower').cost, mine: selectBuild(world, 'mine').cost };
    const towers = { basic: selectBuild(world, 'tower', 'basic'), acid: selectBuild(world, 'tower', 'acid') };
    const mounted = mount();
    const { view, trigger, menu, tower, acid, mine } = mounted;
    view.update(selectHud(world), { placing: null, costs, towers });

    expect(trigger.textContent).toBe('Build ▾');
    expect(trigger.getAttribute('aria-haspopup')).toBe('menu');
    expect(trigger.getAttribute('aria-controls')).toBe(menu.id);
    expect(trigger.closest('.ui-interactive')).not.toBeNull();
    expect(isOpen(mounted)).toBe(false);
    expect(menu.getAttribute('role')).toBe('menu');
    expect(mine.parentElement).toBe(menu);
    expect([...menu.children]).toEqual([tower, acid, mine]);
    for (const item of [tower, acid, mine]) expect(item.getAttribute('role')).toBe('menuitem');
    expect(tower.textContent).toBe(`Tower · ${towers.basic.cost}`);
    expect(itemName(acid)).toBe(`Acid tower · ${towers.acid.cost}`);
    expect(itemNote(acid)).toBe('Corrodes armour. Other towers hit it in full.');
    expect(mine.textContent).toBe(`Gold mine · ${costs.mine}`);

    view.update(base, {
      placing: null,
      costs: { tower: 75, mine: 30 },
      towers: { basic: towerView('basic', 75), acid: towerView('acid', 80) },
    });
    expect(tower.textContent).toBe('Tower · 75');
    expect(itemName(acid)).toBe('Acid tower · 80');
    expect(mine.textContent).toBe('Gold mine · 30');
  });

  it('hides a tower type whose unlock is missing, and skips it from the keyboard', () => {
    const mounted = mount();
    const { view, trigger, tower, acid, mine } = mounted;
    const locked: BuildControls = { ...idle, towers: { ...idle.towers, acid: towerView('acid', 60, false) } };
    view.update({ ...base, gold: 100 }, locked);
    expect(acid.hidden).toBe(true);
    expect(acid.disabled).toBe(true);

    key(trigger, 'ArrowDown');
    expect(document.activeElement).toBe(tower);
    key(tower, 'ArrowDown');
    expect(document.activeElement).toBe(mine);

    view.update({ ...base, gold: 100 }, idle);
    expect([acid.hidden, acid.disabled]).toEqual([false, false]);
  });

  it('shows each cost as the gold coin directly before its amount', () => {
    const { tower, acid, mine } = mount();
    for (const [item, cost] of [
      [tower, idle.towers.basic.cost],
      [acid, idle.towers.acid.cost],
      [mine, idle.costs.mine],
    ] as const) {
      const icons = item.querySelectorAll('img');
      expect(icons).toHaveLength(1);
      const [icon] = icons;
      expect(icon?.alt).toBe('gold');
      expect(icon?.getAttribute('src')).toBe(goldIcon);
      expect(icon?.nextSibling?.textContent).toBe(String(cost));
    }
  });

  it('opens on click, starts placement of the picked kind and tower type, and closes', () => {
    const mounted = mount();
    const { view, trigger, tower, acid, mine } = mounted;
    view.update({ ...base, gold: 100 }, idle);

    trigger.click();
    expect(isOpen(mounted)).toBe(true);
    expect(document.activeElement).toBe(tower);
    mine.click();
    expect(build.mock.calls).toEqual([['mine', undefined]]);
    expect(isOpen(mounted)).toBe(false);

    for (const item of [acid, tower]) {
      trigger.click();
      item.click();
      expect(isOpen(mounted)).toBe(false);
    }
    expect(build.mock.calls.slice(1)).toEqual([
      ['tower', 'acid'],
      ['tower', 'basic'],
    ]);
    build.mockClear();

    trigger.click();
    trigger.click();
    expect(isOpen(mounted)).toBe(false);
    expect(build).not.toHaveBeenCalled();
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
    expect(build.mock.calls).toEqual([['mine', undefined]]);
  });

  it('closes on Tab and Shift+Tab without stopping focus from moving', () => {
    const mounted = mount();
    const { trigger, tower, mine } = mounted;
    const tab = (target: HTMLElement, shiftKey: boolean): boolean =>
      target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey, bubbles: true, cancelable: true }));

    for (const [from, shiftKey] of [
      [tower, false],
      [mine, false],
      [tower, true],
      [trigger, false],
    ] as const) {
      trigger.click();
      from.focus();
      expect(isOpen(mounted)).toBe(true);
      expect(tab(from, shiftKey)).toBe(true);
      expect(isOpen(mounted)).toBe(false);
    }
  });

  it('stays open when focus moves inside it or leaves with no relatedTarget, as a click on an item does in Safari', () => {
    const mounted = mount();
    const { trigger, tower, mine } = mounted;
    const focusout = (from: HTMLElement, to: HTMLElement | null): boolean =>
      from.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: to }));

    trigger.click();
    focusout(tower, mine);
    focusout(mine, trigger);
    focusout(trigger, null);
    expect(isOpen(mounted)).toBe(true);
    focusout(tower, document.body);
    expect(isOpen(mounted)).toBe(false);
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
    const { view, trigger, tower, acid, mine } = mount();
    expect(trigger.hasAttribute('data-placing')).toBe(false);

    view.update(base, { ...idle, placing: 'mine' });
    expect(trigger.getAttribute('data-placing')).toBe('mine');
    expect(trigger.disabled).toBe(false);
    expect(mine.classList.contains('hud-build-item-placing')).toBe(true);
    expect(tower.classList.contains('hud-build-item-placing')).toBe(false);

    view.update(base, { ...idle, placing: 'tower' });
    expect(trigger.getAttribute('data-placing')).toBe('tower');
    expect(tower.classList.contains('hud-build-item-placing')).toBe(true);

    // Only the tower type picked shows as held.
    view.update({ ...base, gold: 100 }, idle);
    acid.click();
    view.update({ ...base, gold: 100 }, { ...idle, placing: 'tower' });
    expect([tower, acid, mine].map((item) => item.classList.contains('hud-build-item-placing'))).toEqual([false, true, false]);

    view.update(base, idle);
    expect(trigger.hasAttribute('data-placing')).toBe(false);
    expect(tower.classList.contains('hud-build-item-placing')).toBe(false);
    expect(acid.classList.contains('hud-build-item-placing')).toBe(false);
  });

  it('disables each item while gold is below its own cost, never the trigger', () => {
    const { view, trigger, tower, acid, mine } = mount();

    view.update({ ...base, gold: 24 }, idle);
    expect([trigger.disabled, tower.disabled, acid.disabled, mine.disabled]).toEqual([false, true, true, true]);

    view.update({ ...base, gold: 25 }, idle);
    expect([tower.disabled, acid.disabled, mine.disabled]).toEqual([true, true, false]);

    view.update({ ...base, gold: 50 }, idle);
    expect([tower.disabled, acid.disabled, mine.disabled]).toEqual([false, true, false]);

    view.update({ ...base, gold: 60 }, idle);
    expect([tower.disabled, acid.disabled, mine.disabled]).toEqual([false, false, false]);
    expect(acid.hidden).toBe(false);
  });

  it('touches the menu only when affordability or placing changes, not on every gold change', () => {
    const { view, trigger, menu } = mount();
    // Past every item's cost, so the gold changes below change no affordability.
    view.update({ ...base, gold: 85 }, idle);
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
    expect(button('hud-build-acid').disabled).toBe(true);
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

  it('caps both at 999, the three digits the bar reserves', () => {
    play(3000, 3000, 50);
    expect(readout()).toBe('999 999');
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

describe('lane lines', () => {
  const CRATER: Point = { x: 30.5, y: 30.5 };
  const withCrater: Hud = { ...base, volcano: { ...base.volcano, crater: CRATER } };
  const opened = (x: number, y: number): GameEvent => ({ type: 'laneOpened', lane: 1, x, y, tick: 1 });
  let root: HTMLElement;
  let time: number;
  let view: HudView;

  beforeEach(() => {
    document.body.replaceChildren();
    root = document.createElement('div');
    document.body.append(root);
    time = 1000;
    view = createHud(root, { send: () => undefined, restart: () => undefined, now: () => time });
  });

  /** The line's text while shown, null while hidden. */
  const shown = (testId: string): string | null => {
    const line = byTestId(root, testId);
    return line.hidden ? null : line.textContent;
  };

  it('says which wave the next lane opens in, and nothing once every lane is open', () => {
    view.update(base);
    expect(shown('hud-next-lane')).toBe('New lane at wave 6');
    view.update({ ...base, wave: 6, lanesLive: 2, nextLaneWave: 11 });
    expect(shown('hud-next-lane')).toBe('New lane at wave 11');
    view.update({ ...base, wave: 16, lanesLive: 4, nextLaneWave: null });
    expect(shown('hud-next-lane')).toBeNull();
    expect(byTestId(root, 'hud-next-lane').textContent).toBe('');
  });

  // Words as the fixed view shows each map side: north-west is straight up (#595).
  it.each([
    ['north', 'top right', { x: 30, y: 0.5 }],
    ['east', 'bottom right', { x: 59.5, y: 30 }],
    ['south', 'bottom left', { x: 31, y: 59.5 }],
    ['west', 'top left', { x: 0.5, y: 31 }],
    // Off-axis: the larger offset wins.
    ['north', 'top right', { x: 40, y: 10 }],
    ['west', 'top left', { x: 5, y: 40 }],
  ] as const)('names the map’s %s side as the %s of the screen for a spawn at %o', (side, words, spawn) => {
    expect(sideOf(spawn, CRATER)).toBe(side);
    view.update(withCrater, undefined, [opened(spawn.x, spawn.y)]);
    expect(shown('hud-lane-opened')).toBe(`A new lane opens from the ${words}`);
  });

  it('names no side on a map without a crater', () => {
    view.update(base, undefined, [opened(0.5, 10)]);
    expect(shown('hud-lane-opened')).toBe('A new lane opens');
  });

  it('shows no new-lane line until a lane opens, then for its lifetime of real time, paused or not', () => {
    view.update(withCrater);
    expect(shown('hud-lane-opened')).toBeNull();
    view.update(withCrater, undefined, [opened(30, 0.5)]);
    time += LANE_OPENED_SECONDS * 1000 - 1;
    view.update({ ...withCrater, paused: true });
    expect(shown('hud-lane-opened')).toBe('A new lane opens from the top right');
    time += 1;
    view.update({ ...withCrater, paused: true });
    expect(shown('hud-lane-opened')).toBeNull();
  });

  it('restarts the lifetime when another lane opens', () => {
    view.update(withCrater, undefined, [opened(30, 0.5)]);
    time += LANE_OPENED_SECONDS * 500;
    view.update(withCrater, undefined, [opened(59.5, 30)]);
    time += LANE_OPENED_SECONDS * 500 + 1;
    view.update(withCrater);
    expect(shown('hud-lane-opened')).toBe('A new lane opens from the bottom right');
  });

  it('hides the new-lane line on a restart', () => {
    view.update({ ...withCrater, tick: 5000 }, undefined, [opened(30, 0.5)]);
    view.update({ ...withCrater, tick: 0 });
    expect(shown('hud-lane-opened')).toBeNull();
  });

  it('names seed 1’s lanes at waves 6, 11 and 16 by where they open on screen, and the wave of the next', () => {
    const world = createWorld({ seed: 1 });
    setupGame(world);
    view.update(selectHud(world));
    expect(shown('hud-next-lane')).toBe('New lane at wave 6');
    const announced: (readonly [number, string | null, string | null])[] = [];
    for (let ticks = 0; announced.length < 3 && ticks < 100_000; ticks++) {
      if (selectHud(world).canCallWave) enqueueCommand(world, { type: 'callWave' });
      step(world);
      const events = selectEvents(world);
      if (!events.some((event) => event.type === 'laneOpened')) continue;
      view.update(selectHud(world), undefined, events);
      announced.push([selectHud(world).wave, shown('hud-lane-opened'), shown('hud-next-lane')]);
    }
    expect(announced).toEqual([
      [6, 'A new lane opens from the top right', 'New lane at wave 11'],
      [11, 'A new lane opens from the bottom right', 'New lane at wave 16'],
      [16, 'A new lane opens from the bottom left', null],
    ]);
  });
});

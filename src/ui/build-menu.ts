import type { BuildKind, BuildView, TowerTypeName } from '../sim/index.ts';
import { BUILD_COST_RESOURCE, createCost } from './cost.ts';

interface BuildItem {
  readonly kind: BuildKind;
  /** The tower type a tower item builds; absent for a mine. */
  readonly tower?: TowerTypeName;
  readonly label: string;
  /** Second line, for a building whose use isn't plain from its name. */
  readonly note?: string;
  readonly testId: string;
}

/** One item per tower type and per other kind, in this order. `hud-build` stays the basic tower's test id, as before there was a choice. */
const BUILD_ITEMS = [
  { kind: 'tower', tower: 'basic', label: 'Tower', testId: 'hud-build' },
  {
    kind: 'tower',
    tower: 'acid',
    label: 'Acid tower',
    note: 'Corrodes armour. Other towers hit it in full.',
    testId: 'hud-build-acid',
  },
  { kind: 'mine', label: 'Gold mine', testId: 'hud-build-mine' },
] as const satisfies readonly BuildItem[];

/** What the build menu shows; `main.ts` builds it each frame. */
export interface BuildControls {
  /** `InputController.placing`. */
  readonly placing: BuildKind | null;
  /** `selectBuild(world, kind).cost` for each kind, in gold. The mine item reads its cost here; tower items read `towers`. */
  readonly costs: { readonly [K in BuildKind]: number };
  /** `selectBuild(world, 'tower', type)` for each tower type: its item's cost, and whether it shows at all (`unlocked`). */
  readonly towers: { readonly [T in TowerTypeName]: BuildView };
}

export interface BuildMenu {
  readonly element: HTMLElement;
  update(gold: number, controls: BuildControls): void;
  close(): void;
}

/**
 * One `Build ▾` trigger with a dropdown of kinds (#254): two full-size buttons no longer fit the top bar's line at 1024px.
 * Own flex item in the bar, so on a narrow window it wraps to the second line instead of pushing Restart off the edge.
 */
export function createBuildMenu(build: (kind: BuildKind, tower?: TowerTypeName) => void): BuildMenu {
  const element = document.createElement('div');
  element.className = 'hud hud-builds';

  const trigger = document.createElement('button');
  trigger.type = 'button';
  trigger.className = 'hud-build-trigger';
  trigger.textContent = 'Build ▾';
  trigger.setAttribute('data-testid', 'hud-build-menu');
  trigger.setAttribute('aria-haspopup', 'menu');
  trigger.setAttribute('aria-expanded', 'false');

  const menu = document.createElement('div');
  menu.className = 'hud-build-menu ui-interactive';
  menu.id = 'hud-build-menu-items';
  menu.setAttribute('role', 'menu');
  menu.setAttribute('aria-label', 'Build');
  menu.hidden = true;
  trigger.setAttribute('aria-controls', menu.id);

  /** Which tower item started the placement, so only that item shows as held; only this menu starts one. */
  let heldTower: TowerTypeName = 'basic';

  const items = BUILD_ITEMS.map((item: BuildItem) => {
    const { kind, tower, label, note, testId } = item;
    const button = document.createElement('button');
    button.type = 'button';
    button.setAttribute('role', 'menuitem');
    button.setAttribute('data-testid', testId);
    // Roving focus: arrow keys move between items, Tab leaves the menu.
    button.tabIndex = -1;
    // Disabled until the first build state says what is affordable.
    button.disabled = true;
    // `Tower · <coin> 50`; textContent reads `Tower · 50`, as before the coin.
    const cost = createCost(BUILD_COST_RESOURCE);
    const name = document.createElement('span');
    name.className = 'hud-build-item-name';
    name.append(`${label} · `, cost.element);
    button.append(name);
    if (note !== undefined) {
      const line = document.createElement('span');
      line.className = 'hud-build-item-note';
      line.textContent = note;
      button.append(line);
    }
    button.addEventListener('click', () => {
      close();
      if (tower !== undefined) heldTower = tower;
      build(kind, tower);
    });
    return { kind, tower, button, cost };
  });
  menu.append(...items.map(({ button }) => button));
  element.append(trigger, menu);

  const isOpen = (): boolean => !menu.hidden;
  // A hidden item is also disabled (see `update`), so this skips it too.
  const enabledItems = (): HTMLButtonElement[] => items.map(({ button }) => button).filter((button) => !button.disabled);

  function open(): void {
    menu.hidden = false;
    // Right-aligned to the trigger in CSS; when the trigger wraps to the left of a narrow bar, that would open it off the left edge.
    menu.style.translate = '';
    const shift = menuShift(menu.getBoundingClientRect(), document.documentElement.clientWidth);
    if (shift !== 0) menu.style.translate = `${shift}px 0`;
    trigger.setAttribute('aria-expanded', 'true');
    enabledItems()[0]?.focus();
  }

  function close(): void {
    if (!isOpen()) return;
    menu.hidden = true;
    trigger.setAttribute('aria-expanded', 'false');
  }

  /** Moves focus `step` items along the enabled ones, wrapping. */
  function move(step: number): void {
    const enabled = enabledItems();
    if (enabled.length === 0) return;
    const at = enabled.findIndex((button) => button === document.activeElement);
    const next = at === -1 ? (step > 0 ? 0 : enabled.length - 1) : (at + step + enabled.length) % enabled.length;
    enabled[next]?.focus();
  }

  trigger.addEventListener('click', () => (isOpen() ? close() : open()));
  trigger.addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowDown' && event.key !== 'Enter' && event.key !== ' ') return;
    // Also stops Enter/Space's own click, which would toggle the menu shut again.
    event.preventDefault();
    if (!isOpen()) open();
    else enabledItems()[0]?.focus();
  });

  element.addEventListener('keydown', (event) => {
    if (!isOpen()) return;
    if (event.key === 'Escape') {
      // One Escape closes one layer: the menu, not also the held ghost (input.ts listens on window).
      event.stopPropagation();
      close();
      trigger.focus();
      return;
    }
    if (event.key === 'Tab') {
      // Tab or Shift+Tab leaves the menu closed; no preventDefault, so focus still moves. Not left to focusout: from the
      // bar's last tab stop Tab leaves the page with no relatedTarget, and Shift+Tab lands on the trigger, inside the menu.
      close();
      return;
    }
    if (event.target === trigger) return;
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (step === undefined) return;
    event.preventDefault();
    move(step);
  });

  // Focus moving to another element by other means. Not on a null relatedTarget: in Safari a click doesn't focus a button,
  // so a pointerdown on an item would close the menu before the click lands.
  element.addEventListener('focusout', (event) => {
    if (event.relatedTarget instanceof Node && !element.contains(event.relatedTarget)) close();
  });
  // Covers clicks on the canvas too, which take no focus.
  document.addEventListener(
    'pointerdown',
    (event) => {
      if (event.target instanceof Node && element.contains(event.target)) return;
      close();
    },
    { capture: true },
  );

  return {
    element,
    update(gold, { placing, costs, towers }) {
      for (const { kind, tower, button, cost } of items) {
        const view = tower === undefined ? { cost: costs[kind], unlocked: true } : towers[tower];
        cost.set(view.cost);
        const hidden = !view.unlocked;
        if (button.hidden !== hidden) button.hidden = hidden;
        const disabled = !view.unlocked || gold < view.cost;
        if (button.disabled !== disabled) button.disabled = disabled;
        toggleClass(button, 'hud-build-item-placing', placing === kind && (tower === undefined || tower === heldTower));
      }
      // Same look as the pressed buttons it replaces; an attribute, so tests and styles can read which kind is held.
      if (placing === null) trigger.removeAttribute('data-placing');
      else if (trigger.getAttribute('data-placing') !== placing) trigger.setAttribute('data-placing', placing);
    },
    close,
  };
}

/** Gap the open menu keeps from the viewport's edges: the top bar's side padding. */
const MENU_EDGE_MARGIN = 12;

/**
 * Horizontal px to move a menu at `rect` so it sits inside a `viewportWidth`-wide viewport, `MENU_EDGE_MARGIN` from each edge.
 * A menu wider than that keeps its left edge on screen, where its labels start.
 */
export function menuShift(rect: { readonly left: number; readonly right: number }, viewportWidth: number): number {
  if (rect.left < MENU_EDGE_MARGIN) return MENU_EDGE_MARGIN - rect.left;
  const overRight = rect.right - (viewportWidth - MENU_EDGE_MARGIN);
  if (overRight <= 0) return 0;
  return -Math.min(overRight, rect.left - MENU_EDGE_MARGIN);
}

function toggleClass(element: HTMLElement, name: string, on: boolean): void {
  if (element.classList.contains(name) !== on) element.classList.toggle(name, on);
}

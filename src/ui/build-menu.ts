import type { BuildKind } from '../sim/index.ts';

/** One item per kind, in this order. `hud-build` stays the tower's test id, as before there was a choice. */
const BUILD_ITEMS = [
  { kind: 'tower', label: 'Tower', testId: 'hud-build' },
  { kind: 'mine', label: 'Gold mine', testId: 'hud-build-mine' },
] as const satisfies readonly { readonly kind: BuildKind; readonly label: string; readonly testId: string }[];

/** What the build menu shows; `main.ts` builds it each frame. */
export interface BuildControls {
  /** `InputController.placing`. */
  readonly placing: BuildKind | null;
  /** `selectBuild(world, kind).cost` for each kind. */
  readonly costs: { readonly [K in BuildKind]: number };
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
export function createBuildMenu(build: (kind: BuildKind) => void): BuildMenu {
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

  const items = BUILD_ITEMS.map(({ kind, label, testId }) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.setAttribute('role', 'menuitem');
    button.setAttribute('data-testid', testId);
    // Roving focus: arrow keys move between items, Tab leaves the menu.
    button.tabIndex = -1;
    // Disabled until the first build state says what is affordable.
    button.disabled = true;
    button.textContent = label;
    button.addEventListener('click', () => {
      close();
      build(kind);
    });
    return { kind, label, button };
  });
  menu.append(...items.map(({ button }) => button));
  element.append(trigger, menu);

  const isOpen = (): boolean => !menu.hidden;
  const enabledItems = (): HTMLButtonElement[] => items.map(({ button }) => button).filter((button) => !button.disabled);

  function open(): void {
    menu.hidden = false;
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
    if (event.target === trigger) return;
    if (event.key === 'Tab' && event.shiftKey) {
      // Back to the trigger, closed, as a standard menu button does; focusout can't tell this from a click on the trigger.
      event.preventDefault();
      close();
      trigger.focus();
      return;
    }
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (step === undefined) return;
    event.preventDefault();
    move(step);
  });

  // Tab or a click elsewhere takes focus out of the menu. No relatedTarget: focus left the page, as Tab does from the
  // bar's last tab stop.
  element.addEventListener('focusout', (event) => {
    if (event.relatedTarget instanceof Node && element.contains(event.relatedTarget)) return;
    close();
  });
  // A click on the menu's padding would move focus to <body> and, through focusout, close it.
  menu.addEventListener('mousedown', (event) => event.preventDefault());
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
    update(gold, { placing, costs }) {
      for (const { kind, label, button } of items) {
        const cost = costs[kind];
        setText(button, `${label} · ${cost}`);
        const disabled = gold < cost;
        if (button.disabled !== disabled) button.disabled = disabled;
        toggleClass(button, 'hud-build-item-placing', placing === kind);
      }
      // Same look as the pressed buttons it replaces; an attribute, so tests and styles can read which kind is held.
      if (placing === null) trigger.removeAttribute('data-placing');
      else if (trigger.getAttribute('data-placing') !== placing) trigger.setAttribute('data-placing', placing);
    },
    close,
  };
}

function setText(element: HTMLElement, text: string): void {
  if (element.textContent !== text) element.textContent = text;
}

function toggleClass(element: HTMLElement, name: string, on: boolean): void {
  if (element.classList.contains(name) !== on) element.classList.toggle(name, on);
}

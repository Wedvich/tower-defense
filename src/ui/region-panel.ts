import { selectRegions, type Command, type GameEvent, type Point, type RegionStateView, type WorldReader } from '../sim/index.ts';
import { createCost } from './cost.ts';

/** What the panel needs from the frame besides the world. */
export interface RegionPanelFrame {
  /** `selectHud(world).gold`. */
  readonly gold: number;
  /** The frame's events, read only: a `regionUnlocked` refreshes the shown region's state. */
  readonly events: readonly GameEvent[];
}

/**
 * Why the Unlock button can or can't be pressed, as the panel's `data-state`: `unlockable` (pressable), `gold` (too
 * little gold) or `not-adjacent` (no unlocked region shares an edge with it, so no button at all).
 */
export type RegionPanelState = 'unlockable' | 'gold' | 'not-adjacent';

export interface RegionPanel {
  readonly element: HTMLElement;
  /** The region shown, as an index into `selectRegions`, or null when closed. */
  readonly region: number | null;
  /** Opens on a locked `region`, or closes with null. The next `update` reads its state. */
  show(region: number | null): void;
  /** Once per frame; reads `selectRegions` only on open, on a new world or on a `regionUnlocked`. */
  update(world: WorldReader, frame: RegionPanelFrame): void;
}

/** The locked region whose bounds hold `tile`, by index; null for an unlocked region or off the map. */
export function lockedRegionAt(regions: readonly RegionStateView[], tile: Point): number | null {
  const index = regions.findIndex(
    ({ x, y, size }) => tile.x >= x && tile.x < x + size && tile.y >= y && tile.y < y + size,
  );
  const region = regions[index];
  return region === undefined || region.unlocked ? null : index;
}

/**
 * A locked region's unlock offer, in the lower right where the selection panel sits; a click on the fog deselects, so
 * the two never show together. The Unlock button sends `unlockRegion`; the sim checks adjacency and gold again.
 */
export function createRegionPanel(root: HTMLElement, send: (command: Command) => void): RegionPanel {
  // Interactive so a click on the panel doesn't fall through to the map under it.
  const panel = document.createElement('section');
  panel.className = 'selection-panel ui-interactive';
  panel.setAttribute('data-testid', 'region-panel');
  panel.setAttribute('aria-labelledby', 'region-panel-title');
  panel.hidden = true;

  const title = document.createElement('h2');
  title.id = 'region-panel-title';
  title.className = 'selection-panel-title';
  title.textContent = 'Locked region';

  const reason = document.createElement('p');
  reason.className = 'selection-panel-hint';
  reason.setAttribute('data-testid', 'region-panel-reason');

  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'selection-panel-build';
  button.setAttribute('data-testid', 'region-unlock');
  const cost = createCost('gold');
  cost.element.setAttribute('data-testid', 'region-cost');
  button.append('Unlock · ', cost.element);

  panel.append(title, reason, button);
  root.append(panel);

  let region: number | null = null;
  let view: RegionStateView | null = null;
  let world: WorldReader | null = null;
  let stale = true;

  button.addEventListener('click', (event) => {
    event.stopPropagation();
    if (region === null || button.disabled) return;
    send({ type: 'unlockRegion', region });
  });
  // Enter and Space press the button; window listeners (pan keys, hotkeys) must not also act on them.
  button.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') event.stopPropagation();
  });

  function close(): void {
    region = null;
    view = null;
    if (!panel.hidden) panel.hidden = true;
    panel.removeAttribute('data-region');
    panel.removeAttribute('data-state');
  }

  function render(state: RegionPanelState, gold: number, price: number): void {
    if (panel.dataset['state'] !== state) panel.dataset['state'] = state;
    const text =
      state === 'not-adjacent'
        ? 'Unlock a region next to it first.'
        : state === 'gold'
          ? `Not enough gold: ${price - gold} more needed.`
          : 'Unlock it to build here.';
    if (reason.textContent !== text) reason.textContent = text;
    const hidden = state === 'not-adjacent';
    if (button.hidden !== hidden) button.hidden = hidden;
    const disabled = state !== 'unlockable';
    if (button.disabled !== disabled) button.disabled = disabled;
    cost.set(price);
    if (panel.hidden) panel.hidden = false;
  }

  return {
    element: panel,
    get region() {
      return region;
    },
    show(next) {
      if (next === null) {
        close();
        return;
      }
      region = next;
      panel.dataset['region'] = String(next);
      stale = true;
    },
    update(current, { gold, events }) {
      if (current !== world) {
        world = current;
        // A new world's regions are locked again, and the shown one may be another state.
        close();
        return;
      }
      if (region === null) return;
      for (let i = 0; i < events.length; i++) if (events[i]?.type === 'regionUnlocked') stale = true;
      if (stale || view === null) {
        stale = false;
        view = selectRegions(current)[region] ?? null;
      }
      if (view === null || view.unlocked) {
        close();
        return;
      }
      const price = view.cost.gold;
      render(!view.unlockable ? 'not-adjacent' : gold < price ? 'gold' : 'unlockable', gold, price);
    },
  };
}

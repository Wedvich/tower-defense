import type { ResourceType } from '../sim/index.ts';

/** A cost or amount of one resource, drawn as the resource's coin followed by the number. */
export interface Cost {
  readonly element: HTMLElement;
  /** Touches the DOM only when the amount changed: the HUD calls this every frame. */
  set(amount: number): void;
}

/**
 * Icon URL by naming convention, so a new resource needs only its `assets/icons/resource-<resource>.svg`.
 * Vite turns this template into a glob over the folder, so every icon there is bundled.
 */
export function resourceIconUrl(resource: ResourceType): string {
  return new URL(`../../assets/icons/resource-${resource}.svg`, import.meta.url).href;
}

/**
 * `<span class="cost"><img alt="gold">25</span>`. The icon adds no text, so `textContent` is the bare amount, as before
 * the coin (e2e tests match it); its alt makes a screen reader say "gold 25".
 */
export function createCost(resource: ResourceType, amount?: number): Cost {
  const element = document.createElement('span');
  element.className = 'cost';

  const icon = document.createElement('img');
  icon.className = 'resource-icon';
  icon.src = resourceIconUrl(resource);
  icon.alt = resource;
  // No drag ghost when a press on a menu item or the HUD starts a drag.
  icon.draggable = false;

  const text = document.createTextNode('');
  element.append(icon, text);

  const set = (value: number): void => {
    const next = String(value);
    if (text.data !== next) text.data = next;
  };
  if (amount !== undefined) set(amount);
  return { element, set };
}

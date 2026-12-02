// Vite's types for the `?url` import, so the tests' Node-typed project (tsconfig.node.json) can check this file too.
/// <reference types="vite/client" />
import goldIcon from '../../assets/icons/resource-gold.svg?url';
import type { ResourceType } from '../sim/index.ts';

/** One icon per resource: the compiler rejects a `ResourceType` without a row, and Vite and Vitest reject a missing file. */
const RESOURCE_ICONS: { readonly [R in ResourceType]: string } = { gold: goldIcon };

/** Every build cost is gold today (`selectBuild(world, kind).cost`); a kind that costs another resource changes this. */
export const BUILD_COST_RESOURCE: ResourceType = 'gold';

/** A cost or amount of one resource, drawn as the resource's coin followed by the number. */
export interface Cost {
  readonly element: HTMLElement;
  /** Touches the DOM only when the amount changed: the HUD calls this every frame. */
  set(amount: number): void;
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
  icon.src = RESOURCE_ICONS[resource];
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

// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest';
import goldIcon from '../../assets/icons/resource-gold.svg?url';
import { createCost } from './cost.ts';

describe('createCost', () => {
  beforeEach(() => {
    document.body.replaceChildren();
  });

  it('shows the coin, then the amount, with the bare amount as its text and the resource as the coin alt', () => {
    const cost = createCost('gold', 25);
    document.body.append(cost.element);

    const [icon, ...rest] = cost.element.childNodes;
    expect(icon).toBeInstanceOf(HTMLImageElement);
    if (!(icon instanceof HTMLImageElement)) return;
    expect(icon.getAttribute('src')).toBe(goldIcon);
    expect(icon.alt).toBe('gold');
    expect(rest.map((node) => node.textContent)).toEqual(['25']);
    expect(cost.element.textContent).toBe('25');
  });

  it('starts empty without an amount and writes only when the amount changes', () => {
    const cost = createCost('gold');
    document.body.append(cost.element);
    expect(cost.element.textContent).toBe('');

    const observer = new MutationObserver(() => undefined);
    observer.observe(cost.element, { subtree: true, childList: true, characterData: true, attributes: true });
    cost.set(50);
    cost.set(50);
    expect(observer.takeRecords()).toHaveLength(1);
    cost.set(0);
    expect(observer.takeRecords()).toHaveLength(1);
    observer.disconnect();
    expect(cost.element.textContent).toBe('0');
    expect(cost.element.querySelectorAll('img')).toHaveLength(1);
  });
});

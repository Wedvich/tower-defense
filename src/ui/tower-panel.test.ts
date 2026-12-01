// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest';
import { TICK_RATE, type TowerStatsView } from '../sim/index.ts';
import { createTowerPanel, type TowerPanelView } from './tower-panel.ts';

const basic: TowerStatsView = { kills: 0, damageDealt: 0, damage: 5, shotsPerSecond: TICK_RATE / 51, range: 4.5 };

function byTestId(root: HTMLElement, id: string): HTMLElement {
  const element = root.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  if (!element) throw new Error(`No element with data-testid="${id}"`);
  return element;
}

describe('createTowerPanel', () => {
  let root: HTMLElement;
  let panel: TowerPanelView;

  beforeEach(() => {
    document.body.replaceChildren();
    root = document.createElement('div');
    document.body.append(root);
    panel = createTowerPanel(root);
  });

  function text(id: string): string | null {
    return byTestId(root, id).textContent;
  }

  it('starts hidden', () => {
    expect(byTestId(root, 'tower-panel').hidden).toBe(true);
  });

  it('shows a titled panel with the tower’s formatted stats', () => {
    panel.update({ ...basic, kills: 3, damageDealt: 42 });

    const element = byTestId(root, 'tower-panel');
    expect(element.hidden).toBe(false);
    expect(element.querySelector('h2')?.textContent).toBe('Tower');
    expect(text('tower-kills')).toBe('3');
    expect(text('tower-damage-dealt')).toBe('42');
    expect(text('tower-damage')).toBe('5');
    expect(text('tower-fire-rate')).toBe('1.2/s');
    expect(text('tower-range')).toBe('4.5');
  });

  it('labels each row', () => {
    panel.update(basic);

    const labels = [...root.querySelectorAll('dt')].map((dt) => dt.textContent);
    expect(labels).toEqual(['Kills', 'Damage dealt', 'Damage', 'Fire rate', 'Range']);
  });

  it('shows damage dealt as a whole number and keeps one decimal on whole ranges', () => {
    panel.update({ ...basic, damageDealt: 12.75, range: 4 });

    expect(text('tower-damage-dealt')).toBe('12');
    expect(text('tower-range')).toBe('4.0');
  });

  it('updates kills and damage dealt as they change', () => {
    panel.update(basic);
    panel.update({ ...basic, kills: 1, damageDealt: 20 });

    expect(text('tower-kills')).toBe('1');
    expect(text('tower-damage-dealt')).toBe('20');
  });

  it('hides when the selection is not a tower, and shows again on the next tower', () => {
    panel.update(basic);
    panel.update(null);
    expect(byTestId(root, 'tower-panel').hidden).toBe(true);

    panel.update({ ...basic, kills: 7 });
    expect(byTestId(root, 'tower-panel').hidden).toBe(false);
    expect(text('tower-kills')).toBe('7');
  });

  it('writes to the DOM only when a value changes', () => {
    panel.update(basic);
    const element = byTestId(root, 'tower-panel');
    const mutations: MutationRecord[] = [];
    const observer = new MutationObserver((records) => mutations.push(...records));
    observer.observe(element, { subtree: true, childList: true, characterData: true, attributes: true });

    panel.update({ ...basic });
    panel.update({ ...basic });
    mutations.push(...observer.takeRecords());
    expect(mutations).toEqual([]);

    panel.update({ ...basic, kills: 1 });
    mutations.push(...observer.takeRecords());
    observer.disconnect();
    expect(mutations.length).toBeGreaterThan(0);
  });
});

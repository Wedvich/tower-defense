// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest';
import {
  TICK_RATE,
  type DepositView,
  type EnemyView,
  type MineView,
  type SelectionView,
  type TowerStatsView,
} from '../sim/index.ts';
import { createSelectionPanel, type SelectionPanelView } from './selection-panel.ts';

const basic: TowerStatsView = { kills: 0, damageDealt: 0, damage: 5, shotsPerSecond: TICK_RATE / 51, range: 4.5 };
const grunt: EnemyView = { type: 'grunt', health: 10, maxHealth: 10, tilesPerSecond: 1.5 };
const brute: EnemyView = { type: 'brute', health: 40, maxHealth: 40, tilesPerSecond: 1.5 };

function towerSelection(stats: TowerStatsView = basic): SelectionView {
  return { entity: 1, x: 0.5, y: 0.5, range: stats.range, stats, enemy: null, deposit: null, mine: null };
}

function enemySelection(enemy: EnemyView = grunt): SelectionView {
  return { entity: 2, x: 3.2, y: 1.5, range: null, stats: null, enemy, deposit: null, mine: null };
}

const goldMine: MineView = { resource: 'gold', amount: 1, secondsPerPayout: 5 };

function depositSelection(deposit: DepositView): SelectionView {
  return { entity: 4, x: 7.5, y: 2.5, range: null, stats: null, enemy: null, deposit, mine: null };
}

function mineSelection(mine: MineView = goldMine): SelectionView {
  return { entity: 5, x: 7.5, y: 2.5, range: null, stats: null, enemy: null, deposit: null, mine };
}

function byTestId(root: HTMLElement, id: string): HTMLElement {
  const element = root.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  if (!element) throw new Error(`No element with data-testid="${id}"`);
  return element;
}

describe('createSelectionPanel', () => {
  let root: HTMLElement;
  let panel: SelectionPanelView;

  beforeEach(() => {
    document.body.replaceChildren();
    root = document.createElement('div');
    document.body.append(root);
    panel = createSelectionPanel(root);
  });

  function text(id: string): string | null {
    return byTestId(root, id).textContent;
  }

  /** Labels of the rows a reader sees: those in a visible list. */
  function visibleLabels(): (string | null)[] {
    return [...root.querySelectorAll<HTMLElement>('dl:not([hidden]) dt')].map((dt) => dt.textContent);
  }

  function watchMutations(): () => MutationRecord[] {
    const records: MutationRecord[] = [];
    const observer = new MutationObserver((batch) => records.push(...batch));
    observer.observe(byTestId(root, 'selection-panel'), { subtree: true, childList: true, characterData: true, attributes: true });
    return () => {
      records.push(...observer.takeRecords());
      observer.disconnect();
      return records;
    };
  }

  it('starts hidden', () => {
    expect(byTestId(root, 'selection-panel').hidden).toBe(true);
  });

  describe('a tower', () => {
    it('shows a titled panel with the tower’s formatted stats', () => {
      panel.update(towerSelection({ ...basic, kills: 3, damageDealt: 42 }));

      expect(byTestId(root, 'selection-panel').hidden).toBe(false);
      expect(text('selection-panel-title')).toBe('Tower');
      expect(visibleLabels()).toEqual(['Kills', 'Damage dealt', 'Damage', 'Fire rate', 'Range']);
      expect(text('tower-kills')).toBe('3');
      expect(text('tower-damage-dealt')).toBe('42');
      expect(text('tower-damage')).toBe('5');
      expect(text('tower-fire-rate')).toBe('1.2/s');
      expect(text('tower-range')).toBe('4.5');
    });

    it('shows damage dealt as a whole number and keeps one decimal on whole ranges', () => {
      panel.update(towerSelection({ ...basic, damageDealt: 12.75, range: 4 }));

      expect(text('tower-damage-dealt')).toBe('12');
      expect(text('tower-range')).toBe('4.0');
    });

    it('updates kills and damage dealt as they change', () => {
      panel.update(towerSelection());
      panel.update(towerSelection({ ...basic, kills: 1, damageDealt: 20 }));

      expect(text('tower-kills')).toBe('1');
      expect(text('tower-damage-dealt')).toBe('20');
    });
  });

  describe('an enemy', () => {
    it('shows a grunt’s name, health as current / max and speed in tiles per second', () => {
      panel.update(enemySelection({ ...grunt, health: 7 }));

      expect(byTestId(root, 'selection-panel').hidden).toBe(false);
      expect(text('selection-panel-title')).toBe('Grunt');
      expect(visibleLabels()).toEqual(['Health', 'Speed']);
      expect(text('enemy-health')).toBe('7 / 10');
      expect(text('enemy-speed')).toBe('1.5');
    });

    it('names a brute', () => {
      panel.update(enemySelection(brute));

      expect(text('selection-panel-title')).toBe('Brute');
      expect(text('enemy-health')).toBe('40 / 40');
    });

    it('rounds fractional health up, so a living enemy never reads 0', () => {
      panel.update(enemySelection({ ...grunt, health: 0.25 }));

      expect(text('enemy-health')).toBe('1 / 10');
    });

    it('lowers the health as the enemy is hit, touching only the health value', () => {
      panel.update(enemySelection());
      const mutations = watchMutations();

      panel.update(enemySelection({ ...grunt, health: 5 }));

      expect(text('enemy-health')).toBe('5 / 10');
      const touched = new Set(mutations().map((record) => (record.type === 'characterData' ? record.target.parentNode : record.target)));
      expect([...touched]).toEqual([byTestId(root, 'enemy-health')]);
    });

    it('hides the frame the selection reads null, as when the enemy dies or leaks', () => {
      panel.update(enemySelection());
      panel.update(null);

      expect(byTestId(root, 'selection-panel').hidden).toBe(true);
    });
  });

  describe('a gold deposit', () => {
    it('invites building a mine on a free deposit, with no stat rows', () => {
      panel.update(depositSelection({ resource: 'gold', mined: false }));

      expect(byTestId(root, 'selection-panel').hidden).toBe(false);
      expect(text('selection-panel-title')).toBe('Gold Deposit');
      expect(byTestId(root, 'deposit-hint').hidden).toBe(false);
      expect(text('deposit-hint')).toBe('Build a gold mine here');
      expect(visibleLabels()).toEqual([]);
    });

    it('says a mine stands on a mined deposit', () => {
      panel.update(depositSelection({ resource: 'gold', mined: true }));

      expect(text('selection-panel-title')).toBe('Gold Deposit');
      expect(text('deposit-hint')).toBe('A gold mine stands here');
    });

    it('updates the hint when a mine is built on the selected deposit', () => {
      panel.update(depositSelection({ resource: 'gold', mined: false }));
      panel.update(depositSelection({ resource: 'gold', mined: true }));

      expect(text('deposit-hint')).toBe('A gold mine stands here');
    });
  });

  describe('a gold mine', () => {
    it('shows its yield per payout interval', () => {
      panel.update(mineSelection());

      expect(byTestId(root, 'selection-panel').hidden).toBe(false);
      expect(text('selection-panel-title')).toBe('Gold Mine');
      expect(visibleLabels()).toEqual(['Yield']);
      expect(text('mine-yield')).toBe('+1 gold / 5 s');
      expect(byTestId(root, 'deposit-hint').hidden).toBe(true);
    });

    it('keeps one decimal on a fractional interval', () => {
      panel.update(mineSelection({ resource: 'gold', amount: 3, secondsPerPayout: 2.5 }));

      expect(text('mine-yield')).toBe('+3 gold / 2.5 s');
    });

    it('hides the frame the selection reads null, as when the mine is removed', () => {
      panel.update(mineSelection());
      panel.update(null);

      expect(byTestId(root, 'selection-panel').hidden).toBe(true);
    });
  });

  it('switches between tower, enemy, deposit and mine, showing only the current one', () => {
    panel.update(towerSelection());
    panel.update(depositSelection({ resource: 'gold', mined: false }));
    expect(text('selection-panel-title')).toBe('Gold Deposit');
    expect(visibleLabels()).toEqual([]);
    expect(byTestId(root, 'deposit-hint').hidden).toBe(false);

    panel.update(mineSelection());
    expect(text('selection-panel-title')).toBe('Gold Mine');
    expect(visibleLabels()).toEqual(['Yield']);
    expect(byTestId(root, 'deposit-hint').hidden).toBe(true);

    panel.update(enemySelection());
    expect(text('selection-panel-title')).toBe('Grunt');
    expect(visibleLabels()).toEqual(['Health', 'Speed']);

    panel.update(depositSelection({ resource: 'gold', mined: true }));
    expect(text('selection-panel-title')).toBe('Gold Deposit');
    expect(visibleLabels()).toEqual([]);

    panel.update(towerSelection());
    expect(text('selection-panel-title')).toBe('Tower');
    expect(visibleLabels()).toEqual(['Kills', 'Damage dealt', 'Damage', 'Fire rate', 'Range']);
    expect(byTestId(root, 'deposit-hint').hidden).toBe(true);
  });

  it('lets a tower win over a deposit or mine on the same entity', () => {
    panel.update({ ...towerSelection(), deposit: { resource: 'gold', mined: true }, mine: goldMine });

    expect(text('selection-panel-title')).toBe('Tower');
    expect(visibleLabels()).toEqual(['Kills', 'Damage dealt', 'Damage', 'Fire rate', 'Range']);
    expect(byTestId(root, 'deposit-hint').hidden).toBe(true);
  });

  it('switches between a tower and an enemy without showing both', () => {
    panel.update(enemySelection());
    panel.update(towerSelection());

    expect(text('selection-panel-title')).toBe('Tower');
    expect(visibleLabels()).toEqual(['Kills', 'Damage dealt', 'Damage', 'Fire rate', 'Range']);

    panel.update(enemySelection(brute));

    expect(text('selection-panel-title')).toBe('Brute');
    expect(visibleLabels()).toEqual(['Health', 'Speed']);
  });

  it('hides on deselect and shows the next selection fresh', () => {
    panel.update(towerSelection());
    panel.update(null);
    expect(byTestId(root, 'selection-panel').hidden).toBe(true);

    panel.update(enemySelection({ ...grunt, health: 3 }));
    expect(byTestId(root, 'selection-panel').hidden).toBe(false);
    expect(text('enemy-health')).toBe('3 / 10');
  });

  it('hides for a selection that is none of tower, enemy, deposit or mine', () => {
    panel.update({ entity: 3, x: 0, y: 0, range: null, stats: null, enemy: null, deposit: null, mine: null });

    expect(byTestId(root, 'selection-panel').hidden).toBe(true);
  });

  it('writes to the DOM only when a shown value changes', () => {
    panel.update(towerSelection());
    let mutations = watchMutations();
    panel.update(towerSelection({ ...basic }));
    panel.update(towerSelection({ ...basic }));
    expect(mutations()).toEqual([]);

    panel.update(enemySelection());
    mutations = watchMutations();
    panel.update(enemySelection({ ...grunt }));
    panel.update(enemySelection({ ...grunt, health: 9.5 }));
    expect(mutations()).toEqual([]);

    panel.update(depositSelection({ resource: 'gold', mined: false }));
    mutations = watchMutations();
    panel.update(depositSelection({ resource: 'gold', mined: false }));
    expect(mutations()).toEqual([]);

    panel.update(mineSelection());
    mutations = watchMutations();
    panel.update(mineSelection({ ...goldMine }));
    expect(mutations()).toEqual([]);
  });
});

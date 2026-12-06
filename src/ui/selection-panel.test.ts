// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest';
import {
  TICK_RATE,
  type DepositView,
  type EnemyView,
  type MineView,
  type Command,
  type Point,
  type SelectionView,
  type TowerStatsView,
} from '../sim/index.ts';
import { createSelectionPanel, type MineBuild, type SelectionPanelView } from './selection-panel.ts';

const basic: TowerStatsView = { kills: 0, damageDealt: 0, damage: 5, shotsPerSecond: TICK_RATE / 51, range: 4.5, starter: false, tier: 'basic', level: 1, upgrades: [] };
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
  let sent: Command[];

  beforeEach(() => {
    document.body.replaceChildren();
    root = document.createElement('div');
    document.body.append(root);
    sent = [];
    panel = createSelectionPanel(root, (command) => sent.push(command));
  });

  /** Enough gold, and every tile buildable, unless a test says otherwise. */
  const affordable: MineBuild = { gold: 100, cost: 25, canPlace: () => true };

  function show(selection: SelectionView | null, mine: MineBuild = affordable): void {
    panel.update(selection, mine);
  }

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
      show(towerSelection({ ...basic, kills: 3, damageDealt: 42 }));

      expect(byTestId(root, 'selection-panel').hidden).toBe(false);
      expect(text('selection-panel-title')).toBe('Tower');
      expect(visibleLabels()).toEqual(['Kills', 'Damage dealt', 'Damage', 'Fire rate', 'Range']);
      expect(text('tower-kills')).toBe('3');
      expect(text('tower-damage-dealt')).toBe('42');
      expect(text('tower-damage')).toBe('5');
      expect(text('tower-fire-rate')).toBe('1.2/s');
      expect(text('tower-range')).toBe('4.5');
    });

    it('says a built tower doesn’t shoot into the fog, without the starter tag', () => {
      show(towerSelection());

      expect(byTestId(root, 'tower-fog-note').hidden).toBe(false);
      expect(text('tower-fog-note')).toBe("Doesn't shoot into the fog");
      expect(byTestId(root, 'tower-starter').hidden).toBe(true);
    });

    it('tags the starter tower and says it doesn’t shoot into the fog either', () => {
      show(towerSelection({ ...basic, starter: true }));

      expect(text('selection-panel-title')).toBe('Tower');
      expect(byTestId(root, 'tower-starter').hidden).toBe(false);
      expect(text('tower-starter')).toBe('Starter tower');
      expect(byTestId(root, 'tower-fog-note').hidden).toBe(false);
    });

    it('drops the starter tag when the selection moves to a built tower, and both lines off a tower', () => {
      show(towerSelection({ ...basic, starter: true }));
      show(towerSelection());
      expect(byTestId(root, 'tower-starter').hidden).toBe(true);

      show(towerSelection({ ...basic, starter: true }));
      show(enemySelection());
      expect(byTestId(root, 'tower-starter').hidden).toBe(true);
      expect(byTestId(root, 'tower-fog-note').hidden).toBe(true);
    });

    it('shows damage dealt as a whole number and keeps one decimal on whole ranges', () => {
      show(towerSelection({ ...basic, damageDealt: 12.75, range: 4 }));

      expect(text('tower-damage-dealt')).toBe('12');
      expect(text('tower-range')).toBe('4.0');
    });

    it('updates kills and damage dealt as they change', () => {
      show(towerSelection());
      show(towerSelection({ ...basic, kills: 1, damageDealt: 20 }));

      expect(text('tower-kills')).toBe('1');
      expect(text('tower-damage-dealt')).toBe('20');
    });
  });

  describe('an enemy', () => {
    it('shows a grunt’s name, health as current / max and speed in tiles per second', () => {
      show(enemySelection({ ...grunt, health: 7 }));

      expect(byTestId(root, 'selection-panel').hidden).toBe(false);
      expect(text('selection-panel-title')).toBe('Grunt');
      expect(visibleLabels()).toEqual(['Health', 'Speed']);
      expect(text('enemy-health')).toBe('7 / 10');
      expect(text('enemy-speed')).toBe('1.5');
    });

    it('names a brute', () => {
      show(enemySelection(brute));

      expect(text('selection-panel-title')).toBe('Brute');
      expect(text('enemy-health')).toBe('40 / 40');
    });

    it('rounds fractional health up, so a living enemy never reads 0', () => {
      show(enemySelection({ ...grunt, health: 0.25 }));

      expect(text('enemy-health')).toBe('1 / 10');
    });

    it('lowers the health as the enemy is hit, touching only the health value', () => {
      show(enemySelection());
      const mutations = watchMutations();

      show(enemySelection({ ...grunt, health: 5 }));

      expect(text('enemy-health')).toBe('5 / 10');
      const touched = new Set(mutations().map((record) => (record.type === 'characterData' ? record.target.parentNode : record.target)));
      expect([...touched]).toEqual([byTestId(root, 'enemy-health')]);
    });

    it('hides the frame the selection reads null, as when the enemy dies or leaks', () => {
      show(enemySelection());
      show(null);

      expect(byTestId(root, 'selection-panel').hidden).toBe(true);
    });
  });

  describe('a gold deposit', () => {
    it('invites building a mine on a free deposit, with no stat rows', () => {
      show(depositSelection({ resource: 'gold', mined: false }));

      expect(byTestId(root, 'selection-panel').hidden).toBe(false);
      expect(text('selection-panel-title')).toBe('Gold Deposit');
      expect(byTestId(root, 'deposit-hint').hidden).toBe(false);
      expect(text('deposit-hint')).toBe('Build a gold mine here');
      expect(visibleLabels()).toEqual([]);
    });

    it('says a mine stands on a mined deposit', () => {
      show(depositSelection({ resource: 'gold', mined: true }));

      expect(text('selection-panel-title')).toBe('Gold Deposit');
      expect(text('deposit-hint')).toBe('A gold mine stands here');
    });

    it('updates the hint when a mine is built on the selected deposit', () => {
      show(depositSelection({ resource: 'gold', mined: false }));
      show(depositSelection({ resource: 'gold', mined: true }));

      expect(text('deposit-hint')).toBe('A gold mine stands here');
    });
  });

  describe('a gold mine', () => {
    it('shows its yield per payout interval', () => {
      show(mineSelection());

      expect(byTestId(root, 'selection-panel').hidden).toBe(false);
      expect(text('selection-panel-title')).toBe('Gold Mine');
      expect(visibleLabels()).toEqual(['Yield']);
      expect(text('mine-yield')).toBe('+1 gold / 5 s');
      expect(byTestId(root, 'deposit-hint').hidden).toBe(true);
    });

    it('keeps one decimal on a fractional interval', () => {
      show(mineSelection({ resource: 'gold', amount: 3, secondsPerPayout: 2.5 }));

      expect(text('mine-yield')).toBe('+3 gold / 2.5 s');
    });

    it('hides the frame the selection reads null, as when the mine is removed', () => {
      show(mineSelection());
      show(null);

      expect(byTestId(root, 'selection-panel').hidden).toBe(true);
    });
  });

  it('switches between tower, enemy, deposit and mine, showing only the current one', () => {
    show(towerSelection());
    show(depositSelection({ resource: 'gold', mined: false }));
    expect(text('selection-panel-title')).toBe('Gold Deposit');
    expect(visibleLabels()).toEqual([]);
    expect(byTestId(root, 'deposit-hint').hidden).toBe(false);

    show(mineSelection());
    expect(text('selection-panel-title')).toBe('Gold Mine');
    expect(visibleLabels()).toEqual(['Yield']);
    expect(byTestId(root, 'deposit-hint').hidden).toBe(true);

    show(enemySelection());
    expect(text('selection-panel-title')).toBe('Grunt');
    expect(visibleLabels()).toEqual(['Health', 'Speed']);

    show(depositSelection({ resource: 'gold', mined: true }));
    expect(text('selection-panel-title')).toBe('Gold Deposit');
    expect(visibleLabels()).toEqual([]);

    show(towerSelection());
    expect(text('selection-panel-title')).toBe('Tower');
    expect(visibleLabels()).toEqual(['Kills', 'Damage dealt', 'Damage', 'Fire rate', 'Range']);
    expect(byTestId(root, 'deposit-hint').hidden).toBe(true);
  });

  it('lets a tower win over a deposit or mine on the same entity', () => {
    show({ ...towerSelection(), deposit: { resource: 'gold', mined: true }, mine: goldMine });

    expect(text('selection-panel-title')).toBe('Tower');
    expect(visibleLabels()).toEqual(['Kills', 'Damage dealt', 'Damage', 'Fire rate', 'Range']);
    expect(byTestId(root, 'deposit-hint').hidden).toBe(true);
  });

  it('switches between a tower and an enemy without showing both', () => {
    show(enemySelection());
    show(towerSelection());

    expect(text('selection-panel-title')).toBe('Tower');
    expect(visibleLabels()).toEqual(['Kills', 'Damage dealt', 'Damage', 'Fire rate', 'Range']);

    show(enemySelection(brute));

    expect(text('selection-panel-title')).toBe('Brute');
    expect(visibleLabels()).toEqual(['Health', 'Speed']);
  });

  it('hides on deselect and shows the next selection fresh', () => {
    show(towerSelection());
    show(null);
    expect(byTestId(root, 'selection-panel').hidden).toBe(true);

    show(enemySelection({ ...grunt, health: 3 }));
    expect(byTestId(root, 'selection-panel').hidden).toBe(false);
    expect(text('enemy-health')).toBe('3 / 10');
  });

  it('hides for a selection that is none of tower, enemy, deposit or mine', () => {
    show({ entity: 3, x: 0, y: 0, range: null, stats: null, enemy: null, deposit: null, mine: null });

    expect(byTestId(root, 'selection-panel').hidden).toBe(true);
  });

  it('writes to the DOM only when a shown value changes', () => {
    show(towerSelection());
    let mutations = watchMutations();
    show(towerSelection({ ...basic }));
    show(towerSelection({ ...basic }));
    expect(mutations()).toEqual([]);

    show(enemySelection());
    mutations = watchMutations();
    show(enemySelection({ ...grunt }));
    show(enemySelection({ ...grunt, health: 9.5 }));
    expect(mutations()).toEqual([]);

    show(depositSelection({ resource: 'gold', mined: false }));
    mutations = watchMutations();
    show(depositSelection({ resource: 'gold', mined: false }));
    expect(mutations()).toEqual([]);

    show(mineSelection());
    mutations = watchMutations();
    show(mineSelection({ ...goldMine }));
    expect(mutations()).toEqual([]);
  });

  describe('the Build button', () => {
    const free = depositSelection({ resource: 'gold', mined: false });

    function button(): HTMLButtonElement {
      const element = byTestId(root, 'deposit-build');
      if (!(element instanceof HTMLButtonElement)) throw new Error('deposit-build is not a button');
      return element;
    }

    it('offers to build a mine on a free deposit, showing the cost behind the resource’s coin', () => {
      show(free, { ...affordable, cost: 25 });

      expect(button().hidden).toBe(false);
      expect(button().disabled).toBe(false);
      // The coin is an <img alt="gold"> and adds no text.
      expect(button().textContent).toBe('Build gold mine · 25');
      expect(button().querySelector('.cost img')?.getAttribute('alt')).toBe('gold');
      // The hint stays above it.
      expect(text('deposit-hint')).toBe('Build a gold mine here');
    });

    it('follows the mine’s cost as the sim reports it', () => {
      show(free, { ...affordable, cost: 40 });
      expect(button().textContent).toBe('Build gold mine · 40');
    });

    it('is disabled below the cost and enables the frame gold reaches it', () => {
      show(free, { ...affordable, gold: 24, cost: 25 });
      expect(button().disabled).toBe(true);

      show(free, { ...affordable, gold: 25, cost: 25 });
      expect(button().disabled).toBe(false);

      show(free, { ...affordable, gold: 10, cost: 25 });
      expect(button().disabled).toBe(true);
    });

    it('is disabled when the placement rule rejects the deposit’s tile, asking about its integer tile', () => {
      const asked: Point[] = [];
      show(free, {
        ...affordable,
        canPlace: (tile) => {
          asked.push({ ...tile });
          return false;
        },
      });

      expect(button().disabled).toBe(true);
      expect(asked).toEqual([{ x: 7, y: 2 }]);
    });

    it('sends placeMine at the deposit’s integer tile on click', () => {
      show(free);
      button().click();

      expect(sent).toEqual([{ type: 'placeMine', x: 7, y: 2 }]);
    });

    it('sends nothing while disabled', () => {
      show(free, { ...affordable, gold: 0 });
      button().click();

      expect(sent).toEqual([]);
    });

    it('keeps its click and its Enter and Space from reaching listeners outside the panel', () => {
      show(free);
      const seen: string[] = [];
      const record = (event: Event): void => {
        seen.push(event instanceof KeyboardEvent ? `${event.type}:${event.key}` : event.type);
      };
      window.addEventListener('click', record);
      window.addEventListener('keydown', record);
      try {
        button().click();
        for (const key of ['Enter', ' ']) {
          button().dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
        }
        // Escape still deselects, and pan keys still pan, with the button focused.
        button().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      } finally {
        window.removeEventListener('click', record);
        window.removeEventListener('keydown', record);
      }

      expect(seen).toEqual(['keydown:Escape']);
      expect(sent).toEqual([{ type: 'placeMine', x: 7, y: 2 }]);
    });

    it('goes once the mine stands, leaving the hint that says so', () => {
      show(free);
      show(depositSelection({ resource: 'gold', mined: true }));

      expect(button().hidden).toBe(true);
      expect(text('deposit-hint')).toBe('A gold mine stands here');
    });

    it('is not offered for a tower, an enemy, a mine or nothing', () => {
      for (const selection of [towerSelection(), enemySelection(), mineSelection(), null]) {
        show(selection);
        expect(button().hidden).toBe(true);
      }
    });

    it('asks the placement rule only while a free deposit is shown', () => {
      let asked = 0;
      const counting: MineBuild = {
        ...affordable,
        canPlace: () => {
          asked += 1;
          return true;
        },
      };
      for (const selection of [towerSelection(), enemySelection(), mineSelection(), null]) show(selection, counting);
      show(depositSelection({ resource: 'gold', mined: true }), counting);

      expect(asked).toBe(0);
    });

    it('sends nothing for a deposit that is no longer shown', () => {
      show(free);
      const pressed = button();
      show(null);
      pressed.click();

      expect(sent).toEqual([]);
    });
  });
});

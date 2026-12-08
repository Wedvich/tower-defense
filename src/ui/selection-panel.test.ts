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
  type UpgradeView,
} from '../sim/index.ts';
import { createSelectionPanel, type MineBuild, type SelectionPanelView } from './selection-panel.ts';

const basic: TowerStatsView = { kills: 0, damageDealt: 0, damage: 5, armourDamage: 2.5, onHit: null, shotsPerSecond: TICK_RATE / 51, range: 4.5, starter: false, type: 'basic', targeting: 'furthest', tier: 'basic', level: 1, upgrades: [] };
const toTier2: UpgradeView = { to: 'basic.2', level: 2, cost: 60, damage: 10, armourDamage: 5, onHit: null, shotsPerSecond: TICK_RATE / 51, range: 5.5, check: { ok: true } };
const upgradable: TowerStatsView = { ...basic, upgrades: [toTier2] };
const tier2: TowerStatsView = { ...basic, damage: 10, armourDamage: 5, range: 5.5, tier: 'basic.2', level: 2, upgrades: [] };
const corrosion = { status: 'corroded', ticks: 4 * TICK_RATE, strength: 16 } as const;
const acid: TowerStatsView = { ...basic, damage: 2, armourDamage: 2, onHit: corrosion, shotsPerSecond: 1, type: 'acid', targeting: 'uncorrodedArmourFirst', tier: 'acid' };
const toAcid2: UpgradeView = { to: 'acid.2', level: 2, cost: 60, damage: 3, armourDamage: 3, onHit: corrosion, shotsPerSecond: 1, range: 5.5, check: { ok: true } };
const grunt: EnemyView = { type: 'grunt', health: 10, maxHealth: 10, armour: 0, maxArmour: 0, corrodedSeconds: null, tilesPerSecond: 1.5 };
const brute: EnemyView = { type: 'brute', health: 20, maxHealth: 20, armour: 10, maxArmour: 10, corrodedSeconds: null, tilesPerSecond: 1.5 };

function towerSelection(stats: TowerStatsView = basic, entity = 1): SelectionView {
  return { entity, x: 0.5, y: 0.5, range: stats.range, stats, enemy: null, deposit: null, mine: null };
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
    return [...root.querySelectorAll<HTMLElement>('dl:not([hidden]) dt:not([hidden])')].map((dt) => dt.textContent);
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
      expect(text('selection-panel-title')).toBe('Basic tower');
      expect(visibleLabels()).toEqual(['Kills', 'Damage dealt', 'Damage', 'Vs armour', 'Fire rate', 'Range']);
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

      expect(text('selection-panel-title')).toBe('Basic tower');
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

  describe('a tower against armour', () => {
    it('says what a basic tower takes off armour, whole values without a decimal', () => {
      show(towerSelection());
      expect(text('tower-vs-armour')).toBe('2.5');

      show(towerSelection(tier2));
      expect(text('tower-vs-armour')).toBe('5');
    });

    it('gives no corrosion row or targeting line to a basic tower', () => {
      show(towerSelection());

      expect(visibleLabels()).not.toContain('Corrodes');
      expect(byTestId(root, 'tower-targeting-note').hidden).toBe(true);
    });

    it('names an acid tower and shows its corrosion and targeting rule', () => {
      show(towerSelection(acid));

      expect(text('selection-panel-title')).toBe('Acid tower');
      expect(visibleLabels()).toEqual(['Kills', 'Damage dealt', 'Damage', 'Vs armour', 'Fire rate', 'Range', 'Corrodes']);
      expect(text('tower-vs-armour')).toBe('2');
      expect(text('tower-on-hit-corroded')).toBe('4 s · 16/s');
      expect(byTestId(root, 'tower-targeting-note').hidden).toBe(false);
      expect(text('tower-targeting-note')).toBe('Targets uncorroded armour first');
    });

    it('drops the acid rows and the heading when the selection moves to a basic tower', () => {
      show(towerSelection(acid));
      show(towerSelection());

      expect(text('selection-panel-title')).toBe('Basic tower');
      expect(visibleLabels()).not.toContain('Corrodes');
      expect(byTestId(root, 'tower-targeting-note').hidden).toBe(true);
    });

    it('previews the acid upgrade: vs armour rises, corrosion unchanged reads no arrow', () => {
      show(towerSelection({ ...acid, upgrades: [toAcid2] }));
      byTestId(root, 'tower-upgrade').dispatchEvent(new PointerEvent('pointerenter'));
      show(towerSelection({ ...acid, upgrades: [toAcid2] }));

      expect(text('tower-damage')).toBe('2 → 3');
      expect(text('tower-vs-armour')).toBe('2 → 3');
      expect(text('tower-on-hit-corroded')).toBe('4 s · 16/s');
    });

    it('previews a change in corrosion as old → new, a rise when it lasts or wears more', () => {
      const stronger: UpgradeView = { ...toAcid2, onHit: { ...corrosion, ticks: 5 * TICK_RATE, strength: 20 } };
      const weaker: UpgradeView = { ...toAcid2, onHit: { ...corrosion, strength: 12.5 } };
      show(towerSelection({ ...acid, upgrades: [stronger] }));
      byTestId(root, 'tower-upgrade').dispatchEvent(new PointerEvent('pointerenter'));
      show(towerSelection({ ...acid, upgrades: [stronger] }));

      expect(text('tower-on-hit-corroded')).toBe('4 s · 16/s → 5 s · 20/s');
      expect(root.querySelector('[data-testid="tower-on-hit-corroded"] .selection-panel-change')?.getAttribute('data-change')).toBe('rise');

      show(towerSelection({ ...acid, upgrades: [weaker] }));
      byTestId(root, 'tower-upgrade').dispatchEvent(new PointerEvent('pointerenter'));
      show(towerSelection({ ...acid, upgrades: [weaker] }));

      expect(text('tower-on-hit-corroded')).toBe('4 s · 16/s → 4 s · 12.5/s');
      expect(root.querySelector('[data-testid="tower-on-hit-corroded"] .selection-panel-change')?.getAttribute('data-change')).toBe('fall');
    });
  });

  describe('an enemy’s armour', () => {
    it('shows an armoured enemy’s armour under health, with what it does', () => {
      show(enemySelection({ ...brute, armour: 23, maxArmour: 29 }));

      expect(visibleLabels()).toEqual(['Health', 'Armour', 'Speed']);
      expect(text('enemy-armour')).toBe('23 / 29');
      expect(byTestId(root, 'enemy-armour-note').hidden).toBe(false);
      expect(text('enemy-armour-note')).toBe('Blocks 5 of each hit, at most half. Acid corrodes it.');
      expect(byTestId(root, 'enemy-corroded-note').hidden).toBe(true);
    });

    it('rounds fractional armour up, so armour still blocking never reads 0', () => {
      show(enemySelection({ ...brute, armour: 0.2 }));

      expect(text('enemy-armour')).toBe('1 / 10');
      expect(byTestId(root, 'enemy-armour-note').hidden).toBe(false);
    });

    it('hides the armour line once armour is gone, keeps the row at 0, and shows the line again if armour returns', () => {
      show(enemySelection(brute));
      expect(byTestId(root, 'enemy-armour-note').hidden).toBe(false);

      show(enemySelection({ ...brute, armour: 0 }));
      expect(visibleLabels()).toEqual(['Health', 'Armour', 'Speed']);
      expect(text('enemy-armour')).toBe('0 / 10');
      expect(byTestId(root, 'enemy-armour-note').hidden).toBe(true);

      show(enemySelection({ ...brute, armour: 0.5 }));
      expect(byTestId(root, 'enemy-armour-note').hidden).toBe(false);
    });

    it('shows corrosion with one decimal while it lasts, and drops it when it ends', () => {
      show(enemySelection({ ...brute, armour: 6, corrodedSeconds: 3.2 }));

      expect(visibleLabels()).toEqual(['Health', 'Armour', 'Corroded', 'Speed']);
      expect(text('enemy-corroded')).toBe('3.2 s');
      expect(byTestId(root, 'enemy-corroded-note').hidden).toBe(false);
      expect(text('enemy-corroded-note')).toBe("Armour wears away and doesn't block.");

      show(enemySelection({ ...brute, armour: 6, corrodedSeconds: 3 }));
      expect(text('enemy-corroded')).toBe('3.0 s');

      show(enemySelection({ ...brute, armour: 0, corrodedSeconds: null }));
      expect(visibleLabels()).toEqual(['Health', 'Armour', 'Speed']);
      expect(text('enemy-armour')).toBe('0 / 10');
      expect(byTestId(root, 'enemy-corroded-note').hidden).toBe(true);
    });

    it('shows no armour rows or lines on an enemy without armour', () => {
      show(enemySelection(brute));
      show(enemySelection());

      expect(visibleLabels()).toEqual(['Health', 'Speed']);
      expect(byTestId(root, 'enemy-armour-note').hidden).toBe(true);
      expect(byTestId(root, 'enemy-corroded-note').hidden).toBe(true);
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
      expect(text('enemy-health')).toBe('20 / 20');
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
    expect(text('selection-panel-title')).toBe('Basic tower');
    expect(visibleLabels()).toEqual(['Kills', 'Damage dealt', 'Damage', 'Vs armour', 'Fire rate', 'Range']);
    expect(byTestId(root, 'deposit-hint').hidden).toBe(true);
  });

  it('lets a tower win over a deposit or mine on the same entity', () => {
    show({ ...towerSelection(), deposit: { resource: 'gold', mined: true }, mine: goldMine });

    expect(text('selection-panel-title')).toBe('Basic tower');
    expect(visibleLabels()).toEqual(['Kills', 'Damage dealt', 'Damage', 'Vs armour', 'Fire rate', 'Range']);
    expect(byTestId(root, 'deposit-hint').hidden).toBe(true);
  });

  it('switches between a tower and an enemy without showing both', () => {
    show(enemySelection());
    show(towerSelection());

    expect(text('selection-panel-title')).toBe('Basic tower');
    expect(visibleLabels()).toEqual(['Kills', 'Damage dealt', 'Damage', 'Vs armour', 'Fire rate', 'Range']);

    show(enemySelection(brute));

    expect(text('selection-panel-title')).toBe('Brute');
    expect(visibleLabels()).toEqual(['Health', 'Armour', 'Speed']);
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

  describe('the tier tag', () => {
    it('names tier 1 and tier 2 beside the starter tag, and goes off a tower', () => {
      show(towerSelection({ ...basic, starter: true }));
      expect(byTestId(root, 'tower-tier').hidden).toBe(false);
      expect(text('tower-tier')).toBe('Tier 1');
      expect(text('tower-starter')).toBe('Starter tower');

      show(towerSelection(tier2));
      expect(text('tower-tier')).toBe('Tier 2');

      show(enemySelection());
      expect(byTestId(root, 'tower-tier').parentElement?.hidden).toBe(true);
    });
  });

  describe('the upgrade button', () => {
    const short: TowerStatsView = { ...basic, upgrades: [{ ...toTier2, check: { ok: false, reason: 'gold' } }] };

    function upgradeButtons(): HTMLButtonElement[] {
      return [...root.querySelectorAll<HTMLButtonElement>('button[data-testid="tower-upgrade"]')].filter(
        (button) => button.parentElement?.hidden === false,
      );
    }

    function button(): HTMLButtonElement {
      const found = upgradeButtons();
      const [only] = found;
      if (only === undefined || found.length > 1) throw new Error(`Expected one visible upgrade button, found ${found.length}`);
      return only;
    }

    function cost(): HTMLElement {
      return byTestId(button(), 'tower-upgrade-cost');
    }

    it('offers tier 2 under the fog note at tier 1, with its cost behind the gold coin', () => {
      show(towerSelection(upgradable));

      expect(button().disabled).toBe(false);
      expect(button().textContent).toBe('Upgrade to tier 2 · 60');
      expect(cost().querySelector('img')?.getAttribute('alt')).toBe('gold');
      expect(cost().hasAttribute('data-short')).toBe(false);
      const order = byTestId(root, 'tower-fog-note').compareDocumentPosition(button());
      expect(order & Node.DOCUMENT_POSITION_FOLLOWING).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    });

    function maxTierShown(): boolean {
      const line = byTestId(root, 'tower-max-tier');
      return !line.hidden && line.parentElement?.hidden === false && line.parentElement.parentElement?.hidden === false;
    }

    it('has no button at tier 2, or off a tower', () => {
      show(towerSelection(tier2));
      expect(upgradeButtons()).toEqual([]);

      show(towerSelection(upgradable));
      show(enemySelection());
      expect(upgradeButtons()).toEqual([]);
    });

    describe('at the top tier', () => {
      it('says "Max tier" where the button was, as plain text inside the upgrades area', () => {
        show(towerSelection(tier2));

        expect(maxTierShown()).toBe(true);
        const line = byTestId(root, 'tower-max-tier');
        expect(line.textContent).toBe('Max tier');
        expect(line.tagName).toBe('P');
        expect(line.hasAttribute('tabindex')).toBe(false);
        expect(line.parentElement?.className).toBe('selection-panel-upgrades');
        const order = byTestId(root, 'tower-fog-note').compareDocumentPosition(line);
        expect(order & Node.DOCUMENT_POSITION_FOLLOWING).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
      });

      it('sends nothing and previews nothing when the line is clicked or hovered', () => {
        show(towerSelection(tier2));
        const line = byTestId(root, 'tower-max-tier');
        line.dispatchEvent(new PointerEvent('pointerenter'));
        line.click();
        show(towerSelection(tier2));

        expect(sent).toEqual([]);
        expect(panel.rangePreview).toBeNull();
      });

      it('shows no line at tier 1, whatever the gold or lock state', () => {
        for (const check of [{ ok: true }, { ok: false, reason: 'gold' }, { ok: false, reason: 'locked' }] as const) {
          show(towerSelection({ ...basic, upgrades: [{ ...toTier2, check }] }));
          expect(button().textContent).toContain('Upgrade to tier 2');
          expect(maxTierShown()).toBe(false);
        }
      });

      it('swaps the line and the button as the selection moves between a tier-2 and a tier-1 tower', () => {
        show(towerSelection(tier2, 1));
        expect(maxTierShown()).toBe(true);
        expect(upgradeButtons()).toEqual([]);

        show(towerSelection(upgradable, 2));
        expect(maxTierShown()).toBe(false);
        expect(button().dataset['to']).toBe('basic.2');

        show(towerSelection(tier2, 1));
        expect(maxTierShown()).toBe(true);
        expect(upgradeButtons()).toEqual([]);
      });

      it('goes when the tower it was shown for upgrades in place', () => {
        show(towerSelection(upgradable, 3));
        show(towerSelection(tier2, 3));
        expect(maxTierShown()).toBe(true);
        expect(upgradeButtons()).toEqual([]);
      });

      it('is not shown for an enemy, a mine, a deposit or nothing', () => {
        show(towerSelection(tier2));
        for (const selection of [enemySelection(), mineSelection(), depositSelection({ resource: 'gold', mined: false }), null]) {
          show(selection);
          expect(maxTierShown()).toBe(false);
        }
      });
    });

    it('is disabled with its cost in the danger colour while gold is short, and enables the frame gold reaches it', () => {
      show(towerSelection(short));
      expect(button().disabled).toBe(true);
      expect(cost().hasAttribute('data-short')).toBe(true);
      expect(button().textContent).toBe('Upgrade to tier 2 · 60');

      show(towerSelection(upgradable));
      expect(button().disabled).toBe(false);
      expect(cost().hasAttribute('data-short')).toBe(false);
    });

    it('says "Locked" instead of the cost while the upgrade is locked', () => {
      show(towerSelection({ ...basic, upgrades: [{ ...toTier2, check: { ok: false, reason: 'locked' } }] }));

      expect(button().disabled).toBe(true);
      expect(cost().hidden).toBe(true);
      expect([...button().querySelectorAll('span:not([hidden])')].map((span) => span.textContent)).toEqual(['Locked']);
    });

    it('sends upgradeTower for the shown tower on click, and nothing while disabled', () => {
      show(towerSelection(upgradable, 7));
      button().click();
      expect(sent).toEqual([{ type: 'upgradeTower', entity: 7, to: 'basic.2' }]);

      show(towerSelection(short, 7));
      button().click();
      expect(sent).toHaveLength(1);
    });

    it('keeps its click and its Enter and Space from reaching listeners outside the panel', () => {
      show(towerSelection(upgradable));
      const seen: string[] = [];
      const record = (event: Event): void => {
        seen.push(event instanceof KeyboardEvent ? `${event.type}:${event.key}` : event.type);
      };
      window.addEventListener('click', record);
      window.addEventListener('keydown', record);
      try {
        button().click();
        for (const key of ['Enter', ' ', 'Escape']) {
          button().dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
        }
      } finally {
        window.removeEventListener('click', record);
        window.removeEventListener('keydown', record);
      }

      expect(seen).toEqual(['keydown:Escape']);
    });

    it('sends nothing once the tower is no longer shown', () => {
      show(towerSelection(upgradable));
      const pressed = button();
      show(null);
      pressed.click();

      expect(sent).toEqual([]);
    });

    describe('the preview', () => {
      const hover = (target: HTMLElement): boolean => target.dispatchEvent(new PointerEvent('pointerenter'));
      const unhover = (target: HTMLElement): boolean => target.dispatchEvent(new PointerEvent('pointerleave'));

      /** The visible arrows, as each row's test id and its rise or fall. */
      function arrows(): Record<string, string | undefined> {
        const changes: Record<string, string | undefined> = {};
        for (const span of root.querySelectorAll<HTMLElement>('.selection-panel-change:not([hidden])')) {
          changes[span.parentElement?.getAttribute('data-testid') ?? ''] = span.dataset['change'];
        }
        return changes;
      }

      it('shows old → new on each changed stat while hovered, as a rise, with no arrow on fire rate', () => {
        show(towerSelection(upgradable));
        hover(button());
        show(towerSelection(upgradable));

        expect(text('tower-damage')).toBe('5 → 10');
        expect(text('tower-vs-armour')).toBe('2.5 → 5');
        expect(text('tower-range')).toBe('4.5 → 5.5');
        expect(text('tower-fire-rate')).toBe('1.2/s');
        expect(text('tower-kills')).toBe('0');
        expect(arrows()).toEqual({ 'tower-damage': 'rise', 'tower-vs-armour': 'rise', 'tower-range': 'rise' });

        unhover(button());
        show(towerSelection(upgradable));
        expect(text('tower-damage')).toBe('5');
        expect(text('tower-range')).toBe('4.5');
        expect(arrows()).toEqual({});
      });

      it('marks a stat the upgrade would lower as a fall', () => {
        const slower: TowerStatsView = { ...basic, upgrades: [{ ...toTier2, shotsPerSecond: 0.6 }] };
        show(towerSelection(slower));
        hover(button());
        show(towerSelection(slower));

        expect(text('tower-fire-rate')).toBe('1.2/s → 0.6/s');
        expect(arrows()['tower-fire-rate']).toBe('fall');
      });

      it('previews on a disabled button too, so a player short of gold sees what it gives', () => {
        show(towerSelection(short, 3));
        hover(button());
        show(towerSelection(short, 3));

        expect(text('tower-damage')).toBe('5 → 10');
        expect(panel.rangePreview).toEqual({ entity: 3, range: 5.5 });
      });

      it('sets rangePreview from the upgrade on hover or focus, and clears it on leave or blur', () => {
        show(towerSelection(upgradable, 3));
        expect(panel.rangePreview).toBeNull();

        hover(button());
        expect(panel.rangePreview).toEqual({ entity: 3, range: 5.5 });
        unhover(button());
        expect(panel.rangePreview).toBeNull();

        button().focus();
        expect(panel.rangePreview).toEqual({ entity: 3, range: 5.5 });
        show(towerSelection(upgradable, 3));
        expect(text('tower-damage')).toBe('5 → 10');
        button().blur();
        expect(panel.rangePreview).toBeNull();
      });

      it('keeps the same rangePreview object across frames while nothing changes', () => {
        show(towerSelection(upgradable, 3));
        hover(button());
        const first = panel.rangePreview;
        show(towerSelection(upgradable, 3));
        show(towerSelection({ ...upgradable, kills: 2 }, 3));

        expect(panel.rangePreview).toBe(first);
      });

      it('clears when the upgrade is bought and the button goes', () => {
        show(towerSelection(upgradable, 3));
        hover(button());
        button().click();
        show(towerSelection(tier2, 3));

        expect(panel.rangePreview).toBeNull();
        expect(text('tower-damage')).toBe('10');
        expect(text('tower-range')).toBe('5.5');
        expect(arrows()).toEqual({});
      });

      it('clears when the panel hides or shows something else', () => {
        for (const next of [null, enemySelection(), mineSelection()]) {
          show(towerSelection(upgradable, 3));
          hover(button());
          show(next);
          expect(panel.rangePreview).toBeNull();
        }
      });

      it('clears when the selection switches to another tower, until hovered again there', () => {
        show(towerSelection(upgradable, 3));
        const hovered = button();
        hover(hovered);
        show(towerSelection(upgradable, 4));

        expect(panel.rangePreview).toBeNull();
        expect(text('tower-damage')).toBe('5');

        // The button is reused for the new tower: entering it again previews that tower.
        unhover(hovered);
        hover(button());
        expect(panel.rangePreview).toEqual({ entity: 4, range: 5.5 });
      });

      it('ignores a leave from a button other than the previewed one', () => {
        // Two upgrades from one tier, as a specialisation will offer; 'basic' stands in for the second row.
        const two: TowerStatsView = { ...basic, upgrades: [toTier2, { ...toTier2, to: 'basic', range: 7 }] };
        show(towerSelection(two, 3));
        const [first, second] = upgradeButtons();
        if (first === undefined || second === undefined) throw new Error('Expected two upgrade buttons');

        hover(first);
        hover(second);
        unhover(first);
        expect(panel.rangePreview).toEqual({ entity: 3, range: 7 });
      });
    });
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

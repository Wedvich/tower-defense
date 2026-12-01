import type {
  DepositView,
  EnemyTypeName,
  EnemyView,
  MineView,
  ResourceType,
  SelectionView,
  TowerStatsView,
} from '../sim/index.ts';

export interface SelectionPanelView {
  /** Call once per frame with `selectSelection(world)`; touches the DOM only when something changed. */
  update(selection: SelectionView | null): void;
}

/** A new enemy type is one new entry; the type check makes it required. */
const ENEMY_NAMES = {
  grunt: 'Grunt',
  brute: 'Brute',
} as const satisfies { readonly [K in EnemyTypeName]: string };

/** A new resource is one new entry; the type check makes it required. */
const RESOURCE_NAMES = {
  gold: 'Gold',
} as const satisfies { readonly [K in ResourceType]: string };

interface Row<T> {
  readonly key: string;
  readonly label: string;
  readonly format: (view: T) => string;
}

const TOWER_ROWS: readonly Row<TowerStatsView>[] = [
  { key: 'kills', label: 'Kills', format: (s) => String(Math.floor(s.kills)) },
  { key: 'damage-dealt', label: 'Damage dealt', format: (s) => String(Math.floor(s.damageDealt)) },
  { key: 'damage', label: 'Damage', format: (s) => String(s.damage) },
  { key: 'fire-rate', label: 'Fire rate', format: (s) => `${s.shotsPerSecond.toFixed(1)}/s` },
  { key: 'range', label: 'Range', format: (s) => s.range.toFixed(1) },
];

const ENEMY_ROWS: readonly Row<EnemyView>[] = [
  // Ceil, so a living enemy with fractional health never reads 0.
  { key: 'health', label: 'Health', format: (e) => `${Math.ceil(e.health)} / ${e.maxHealth}` },
  { key: 'speed', label: 'Speed', format: (e) => e.tilesPerSecond.toFixed(1) },
];

const MINE_ROWS: readonly Row<MineView>[] = [
  {
    key: 'yield',
    label: 'Yield',
    // Number() drops a trailing ".0", so a whole interval reads "5 s".
    format: (m) => `+${m.amount} ${RESOURCE_NAMES[m.resource].toLowerCase()} / ${Number(m.secondsPerPayout.toFixed(1))} s`,
  },
];

function depositHint(deposit: DepositView): string {
  const resource = RESOURCE_NAMES[deposit.resource].toLowerCase();
  return deposit.mined ? `A ${resource} mine stands here` : `Build a ${resource} mine here`;
}

interface Section<T> {
  readonly list: HTMLDListElement;
  update(view: T | null): void;
}

function createSection<T>(prefix: string, rows: readonly Row<T>[]): Section<T> {
  const list = document.createElement('dl');
  list.className = 'selection-panel-stats';
  list.hidden = true;
  const values = rows.map(({ key, label, format }) => {
    const term = document.createElement('dt');
    term.textContent = label;
    const value = document.createElement('dd');
    value.setAttribute('data-testid', `${prefix}-${key}`);
    list.append(term, value);
    return { value, format };
  });
  return {
    list,
    update(view) {
      const hidden = view === null;
      if (list.hidden !== hidden) list.hidden = hidden;
      if (view === null) return;
      for (const { value, format } of values) {
        const text = format(view);
        if (value.textContent !== text) value.textContent = text;
      }
    },
  };
}

/**
 * The selected tower's, enemy's, mine's or deposit's details in the lower-right corner; hidden when nothing
 * (or nothing it knows) is selected.
 * One panel for both, so a selection never shows two. Never touches the world.
 */
export function createSelectionPanel(root: HTMLElement): SelectionPanelView {
  // Interactive so a click on the panel doesn't fall through and change the selection under it.
  const panel = document.createElement('section');
  panel.className = 'selection-panel ui-interactive';
  panel.setAttribute('data-testid', 'selection-panel');
  panel.setAttribute('aria-labelledby', 'selection-panel-title');
  panel.hidden = true;

  const title = document.createElement('h2');
  title.id = 'selection-panel-title';
  title.className = 'selection-panel-title';
  title.setAttribute('data-testid', 'selection-panel-title');

  const tower = createSection('tower', TOWER_ROWS);
  const enemy = createSection('enemy', ENEMY_ROWS);
  const mine = createSection('mine', MINE_ROWS);

  const hint = document.createElement('p');
  hint.className = 'selection-panel-hint';
  hint.setAttribute('data-testid', 'deposit-hint');
  hint.hidden = true;

  panel.append(title, tower.list, enemy.list, mine.list, hint);
  root.append(panel);

  return {
    update(selection) {
      // First match wins, tower first; today no entity is two of these.
      const stats = selection?.stats ?? null;
      const enemyView = stats === null ? (selection?.enemy ?? null) : null;
      const mineView = stats === null && enemyView === null ? (selection?.mine ?? null) : null;
      const depositView =
        stats === null && enemyView === null && mineView === null ? (selection?.deposit ?? null) : null;
      const heading = headingFor(stats, enemyView, mineView, depositView);

      const hidden = heading === null;
      if (panel.hidden !== hidden) panel.hidden = hidden;
      if (heading !== null && title.textContent !== heading) title.textContent = heading;
      tower.update(stats);
      enemy.update(enemyView);
      mine.update(mineView);

      const hintHidden = depositView === null;
      if (hint.hidden !== hintHidden) hint.hidden = hintHidden;
      if (depositView === null) return;
      const hintText = depositHint(depositView);
      if (hint.textContent !== hintText) hint.textContent = hintText;
    },
  };
}

function headingFor(
  stats: TowerStatsView | null,
  enemy: EnemyView | null,
  mine: MineView | null,
  deposit: DepositView | null,
): string | null {
  if (stats !== null) return 'Tower';
  if (enemy !== null) return ENEMY_NAMES[enemy.type];
  if (mine !== null) return `${RESOURCE_NAMES[mine.resource]} Mine`;
  if (deposit !== null) return `${RESOURCE_NAMES[deposit.resource]} Deposit`;
  return null;
}

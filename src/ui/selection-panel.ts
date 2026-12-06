import type {
  Command,
  DepositView,
  EnemyTypeName,
  EnemyView,
  MineView,
  Point,
  ResourceType,
  SelectionView,
  TowerStatsView,
} from '../sim/index.ts';
import { BUILD_COST_RESOURCE, createCost } from './cost.ts';

/** What the deposit's Build button needs to know; `main.ts` builds it each frame, as it does the build menu's costs. */
export interface MineBuild {
  /** `selectHud(world).gold`. */
  readonly gold: number;
  /** `selectBuild(world, 'mine').cost`. */
  readonly cost: number;
  /** `selectPlacement(world, tile, 'mine').ok`; called only while a free deposit is shown. */
  canPlace(tile: Point): boolean;
}

export interface SelectionPanelView {
  /** Call once per frame with `selectSelection(world)`; touches the DOM only when something changed. */
  update(selection: SelectionView | null, mine: MineBuild): void;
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
export function createSelectionPanel(root: HTMLElement, send: (command: Command) => void): SelectionPanelView {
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

  // Tag, not a new title, so the heading stays "Tower" for every tower (playtest #592: the pre-placed tower looked unexplained).
  const starter = document.createElement('p');
  starter.className = 'selection-panel-tag';
  starter.setAttribute('data-testid', 'tower-starter');
  starter.textContent = 'Starter tower';
  starter.hidden = true;

  const tower = createSection('tower', TOWER_ROWS);

  // Right under Range: targeting skips enemies in the fog, which is why the range ring stops at the fog edge.
  const fogNote = document.createElement('p');
  fogNote.className = 'selection-panel-note';
  fogNote.setAttribute('data-testid', 'tower-fog-note');
  fogNote.textContent = "Doesn't shoot into the fog";
  fogNote.hidden = true;
  const enemy = createSection('enemy', ENEMY_ROWS);
  const mine = createSection('mine', MINE_ROWS);

  const hint = document.createElement('p');
  hint.className = 'selection-panel-hint';
  hint.setAttribute('data-testid', 'deposit-hint');
  hint.hidden = true;

  const build = createBuildButton(send);

  panel.append(title, starter, tower.list, fogNote, enemy.list, mine.list, hint, build.button);
  root.append(panel);

  return {
    update(selection, mineBuild) {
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
      const starterHidden = stats?.starter !== true;
      if (starter.hidden !== starterHidden) starter.hidden = starterHidden;
      const fogHidden = stats === null;
      if (fogNote.hidden !== fogHidden) fogNote.hidden = fogHidden;
      enemy.update(enemyView);
      mine.update(mineView);

      const hintHidden = depositView === null;
      if (hint.hidden !== hintHidden) hint.hidden = hintHidden;
      const free = selection !== null && depositView !== null && !depositView.mined;
      build.update(free ? { x: selection.x, y: selection.y, resource: depositView.resource } : null, mineBuild);
      if (depositView === null) return;
      const hintText = depositHint(depositView);
      if (hint.textContent !== hintText) hint.textContent = hintText;
    },
  };
}

interface FreeDeposit {
  readonly x: number;
  readonly y: number;
  readonly resource: ResourceType;
}

interface BuildButton {
  readonly button: HTMLButtonElement;
  /** `deposit` is a free deposit's position and resource, or null to hide the button. */
  update(deposit: FreeDeposit | null, mine: MineBuild): void;
}

/**
 * `Build gold mine · <coin> 25` on a free deposit (#393): sends `placeMine` at its tile, so the sim builds it exactly as
 * from the build menu. Disabled by the same rule the sim applies, rechecked every frame, so it enables the frame gold
 * reaches the cost.
 */
function createBuildButton(send: (command: Command) => void): BuildButton {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'selection-panel-build';
  button.setAttribute('data-testid', 'deposit-build');
  button.hidden = true;
  button.disabled = true;
  const label = document.createTextNode('');
  const cost = createCost(BUILD_COST_RESOURCE);
  button.append(label, cost.element);

  let tile: Point | null = null;
  button.addEventListener('click', (event) => {
    // Nothing on the map listens on the panel today; this keeps any future document listener from reading it as a map click.
    event.stopPropagation();
    if (tile === null || button.disabled) return;
    send({ type: 'placeMine', x: tile.x, y: tile.y });
  });
  // Enter and Space press the button; window listeners (pan keys, hotkeys) must not also act on them.
  button.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') event.stopPropagation();
  });

  return {
    button,
    update(deposit, mine) {
      const hidden = deposit === null;
      if (button.hidden !== hidden) button.hidden = hidden;
      if (deposit === null) {
        tile = null;
        return;
      }
      // Position is the tile centre; `placeMine` takes the integer tile. Kept across frames so canPlace gets no new object.
      const x = Math.floor(deposit.x);
      const y = Math.floor(deposit.y);
      if (tile?.x !== x || tile.y !== y) tile = { x, y };
      const text = `Build ${RESOURCE_NAMES[deposit.resource].toLowerCase()} mine · `;
      if (label.data !== text) label.data = text;
      cost.set(mine.cost);
      const disabled = mine.gold < mine.cost || !mine.canPlace(tile);
      if (button.disabled !== disabled) button.disabled = disabled;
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

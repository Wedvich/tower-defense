import {
  TICK_RATE,
  type Command,
  type DepositView,
  type EnemyTypeName,
  type EnemyView,
  type Entity,
  type HitStatus,
  type MineView,
  type Point,
  type ResourceType,
  type SelectionView,
  type StatusKind,
  type TargetRule,
  type TowerStatsView,
  type TowerTierId,
  type TowerTypeName,
  type UpgradeView,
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

/** The range an upgrade would give the tower `entity`, while its button is hovered or focused. */
export interface RangePreview {
  readonly entity: Entity;
  /** In tiles: the button's `UpgradeView.range`. */
  readonly range: number;
}

export interface SelectionPanelView {
  /** Null unless an upgrade button is hovered or focused; render draws it as a second ring (`Overlay.rangePreview`). */
  readonly rangePreview: RangePreview | null;
  /** Call once per frame with `selectSelection(world)`; touches the DOM only when something changed. */
  update(selection: SelectionView | null, mine: MineBuild): void;
}

/** A new enemy type is one new entry; the type check makes it required. */
const ENEMY_NAMES = {
  grunt: 'Grunt',
  brute: 'Brute',
} as const satisfies { readonly [K in EnemyTypeName]: string };

/** A new tower type is one new entry; the heading reads `<name> tower`. */
const TOWER_TYPE_NAMES = {
  basic: 'Basic',
  acid: 'Acid',
} as const satisfies { readonly [K in TowerTypeName]: string };

/** The line under the stats saying how the tower picks its target; null for the plain furthest-along rule. */
const TARGETING_LINES = {
  furthest: null,
  uncorrodedArmourFirst: 'Targets uncorroded armour first',
} as const satisfies { readonly [K in TargetRule]: string | null };

/** The row label for a tower whose hits apply the status. A new status kind is one new entry. */
const ON_HIT_LABELS = {
  corroded: 'Corrodes',
} as const satisfies { readonly [K in StatusKind]: string };

/** A new resource is one new entry; the type check makes it required. */
const RESOURCE_NAMES = {
  gold: 'Gold',
} as const satisfies { readonly [K in ResourceType]: string };

/** From the level, not the tier id, so a new tower type's tiers need no entry here (#658). */
function tierName(level: number): string {
  return `Tier ${level}`;
}

/** What a stat row would read after a change, and whether that's a rise or a fall. */
interface Change {
  readonly text: string;
  readonly rise: boolean;
}

interface Row<T, P = never> {
  readonly key: string;
  readonly label: string;
  readonly format: (view: T) => string;
  /** The row's value after `next`, or null when `next` leaves it as it reads now. */
  readonly change?: (view: T, next: P) => Change | null;
  /** False hides the row, its note included; absent: always shown. */
  readonly shown?: (view: T) => boolean;
  /** A line under the row, across both columns, explaining it. */
  readonly note?: string;
  /** False hides the note while the row stays; absent: shown with the row. */
  readonly noteShown?: (view: T) => boolean;
}

/** A tower stat that an upgrade can change: read the same way from the tower and from the upgrade. */
function towerStat(
  key: string,
  label: string,
  of: (stats: TowerStatsView | UpgradeView) => number,
  show: (value: number) => string,
): Row<TowerStatsView, UpgradeView> {
  return {
    key,
    label,
    format: (s) => show(of(s)),
    change: (s, next) => {
      const text = show(of(next));
      // Compared as shown, so a change too small to read draws no arrow.
      return text === show(of(s)) ? null : { text, rise: of(next) > of(s) };
    },
  };
}

/** Number() drops a trailing ".0", so a whole value reads without decimals and any other with one. */
function oneDecimalIfNeeded(value: number): string {
  return String(Number(value.toFixed(1)));
}

/** `4 s · 16/s`: how long one hit's status lasts and its strength a second; empty for none. */
function formatOnHit(onHit: HitStatus | null): string {
  if (onHit === null) return '';
  return `${oneDecimalIfNeeded(onHit.ticks / TICK_RATE)} s · ${oneDecimalIfNeeded(onHit.strength)}/s`;
}

/** Shown only on a tower whose hits apply `kind`; previewed when an upgrade changes its time or strength. */
function onHitRow(kind: StatusKind): Row<TowerStatsView, UpgradeView> {
  // Duration × strength: what one hit's status does in all, so a longer or stronger one reads as a rise.
  const total = (onHit: HitStatus | null): number =>
    onHit === null || onHit.status !== kind ? 0 : onHit.ticks * onHit.strength;
  return {
    key: `on-hit-${kind}`,
    label: ON_HIT_LABELS[kind],
    format: (s) => formatOnHit(s.onHit),
    shown: (s) => s.onHit?.status === kind,
    change: (s, next) => {
      // A hidden row previews nothing; an upgrade that adds a status shows it once built.
      if (s.onHit?.status !== kind) return null;
      const nextOnHit = next.onHit?.status === kind ? next.onHit : null;
      const text = nextOnHit === null ? 'none' : formatOnHit(nextOnHit);
      return text === formatOnHit(s.onHit) ? null : { text, rise: total(nextOnHit) > total(s.onHit) };
    },
  };
}

const STATUS_KINDS = Object.keys(ON_HIT_LABELS).filter((key): key is StatusKind => key in ON_HIT_LABELS);

const TOWER_ROWS: readonly Row<TowerStatsView, UpgradeView>[] = [
  { key: 'kills', label: 'Kills', format: (s) => String(Math.floor(s.kills)) },
  { key: 'damage-dealt', label: 'Damage dealt', format: (s) => String(Math.floor(s.damageDealt)) },
  towerStat('damage', 'Damage', (s) => s.damage, String),
  towerStat('vs-armour', 'Vs armour', (s) => s.armourDamage, oneDecimalIfNeeded),
  towerStat('fire-rate', 'Fire rate', (s) => s.shotsPerSecond, (v) => `${v.toFixed(1)}/s`),
  towerStat('range', 'Range', (s) => s.range, (v) => v.toFixed(1)),
  ...STATUS_KINDS.map(onHitRow),
];

const ENEMY_ROWS: readonly Row<EnemyView>[] = [
  // Ceil, so a living enemy with fractional health never reads 0.
  { key: 'health', label: 'Health', format: (e) => `${Math.ceil(e.health)} / ${e.maxHealth}` },
  {
    key: 'armour',
    label: 'Armour',
    // Ceil as health, so armour still blocking never reads 0.
    format: (e) => `${Math.ceil(e.armour)} / ${e.maxArmour}`,
    shown: (e) => e.maxArmour > 0,
    // The block's numbers are ARMOUR_BLOCK and ARMOUR_BLOCK_MAX_SHARE in the sim's config; no view carries them.
    note: 'Blocks 5 of each hit, at most half. Acid corrodes it.',
    // Gone armour blocks nothing; the row stays so the enemy still reads as armoured.
    noteShown: (e) => e.armour > 0,
  },
  {
    key: 'corroded',
    label: 'Corroded',
    format: (e) => (e.corrodedSeconds === null ? '' : `${e.corrodedSeconds.toFixed(1)} s`),
    shown: (e) => e.corrodedSeconds !== null,
    note: "Armour wears away and doesn't block.",
  },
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

interface Section<T, P> {
  readonly list: HTMLDListElement;
  /** `next` previews a change: each row it changes reads `old → new`. */
  update(view: T | null, next?: P | null): void;
}

function createSection<T, P = never>(prefix: string, rows: readonly Row<T, P>[]): Section<T, P> {
  const list = document.createElement('dl');
  list.className = 'selection-panel-stats';
  list.hidden = true;
  const values = rows.map(({ key, label, format, change, shown, note, noteShown }) => {
    const term = document.createElement('dt');
    term.textContent = label;
    const value = document.createElement('dd');
    value.setAttribute('data-testid', `${prefix}-${key}`);
    const current = document.createTextNode('');
    value.append(current);
    // Emptied, not only hidden, while nothing is previewed, so the row's text is just its value.
    const arrow = change === undefined ? null : document.createElement('span');
    if (arrow !== null) {
      arrow.className = 'selection-panel-change';
      arrow.hidden = true;
      value.append(arrow);
    }
    list.append(term, value);
    const noteElement = note === undefined ? null : document.createElement('dd');
    if (noteElement !== null) {
      noteElement.className = 'selection-panel-row-note';
      noteElement.setAttribute('data-testid', `${prefix}-${key}-note`);
      noteElement.textContent = note ?? '';
      list.append(noteElement);
    }
    return { elements: [term, value], noteElement, current, arrow, format, change, shown, noteShown };
  });
  return {
    list,
    update(view, next = null) {
      const hidden = view === null;
      if (list.hidden !== hidden) list.hidden = hidden;
      if (view === null) return;
      for (const { elements, noteElement, current, arrow, format, change, shown, noteShown } of values) {
        const rowHidden = shown !== undefined && !shown(view);
        for (const element of elements) if (element.hidden !== rowHidden) element.hidden = rowHidden;
        const noteHidden = rowHidden || (noteShown !== undefined && !noteShown(view));
        if (noteElement !== null && noteElement.hidden !== noteHidden) noteElement.hidden = noteHidden;
        const text = format(view);
        if (current.data !== text) current.data = text;
        if (arrow === null || change === undefined) continue;
        const after = next === null ? null : change(view, next);
        const arrowText = after === null ? '' : ` → ${after.text}`;
        if (arrow.textContent !== arrowText) arrow.textContent = arrowText;
        const arrowHidden = after === null;
        if (arrow.hidden !== arrowHidden) arrow.hidden = arrowHidden;
        const direction = after === null ? undefined : after.rise ? 'rise' : 'fall';
        if (arrow.dataset['change'] !== direction) {
          if (direction === undefined) delete arrow.dataset['change'];
          else arrow.dataset['change'] = direction;
        }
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

  // Tags, not a new title, so the heading names only the tower's type (playtest #592: the pre-placed tower looked unexplained).
  const tags = document.createElement('p');
  tags.className = 'selection-panel-tags';
  tags.hidden = true;
  const starter = document.createElement('span');
  starter.setAttribute('data-testid', 'tower-starter');
  starter.textContent = 'Starter tower';
  starter.hidden = true;
  const tier = document.createElement('span');
  tier.setAttribute('data-testid', 'tower-tier');
  tags.append(starter, tier);

  const tower = createSection('tower', TOWER_ROWS);

  // Right under Range: targeting skips enemies in the fog, which is why the range ring stops at the fog edge.
  const fogNote = document.createElement('p');
  fogNote.className = 'selection-panel-note';
  fogNote.setAttribute('data-testid', 'tower-fog-note');
  fogNote.textContent = "Doesn't shoot into the fog";
  fogNote.hidden = true;
  // Under the fog note: both say how the tower picks its targets.
  const targetingNote = document.createElement('p');
  targetingNote.className = 'selection-panel-note';
  targetingNote.setAttribute('data-testid', 'tower-targeting-note');
  targetingNote.hidden = true;
  // Under the fog note, so the stats don't move when a button comes or goes.
  const upgrades = createUpgradeButtons(send);
  const enemy = createSection('enemy', ENEMY_ROWS);
  const mine = createSection('mine', MINE_ROWS);

  const hint = document.createElement('p');
  hint.className = 'selection-panel-hint';
  hint.setAttribute('data-testid', 'deposit-hint');
  hint.hidden = true;

  const build = createBuildButton(send);

  panel.append(title, tags, tower.list, fogNote, targetingNote, upgrades.element, enemy.list, mine.list, hint, build.button);
  root.append(panel);

  return {
    get rangePreview() {
      return upgrades.rangePreview;
    },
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
      // Before the rows, which read the upgrade it previews.
      upgrades.update(stats === null || selection === null ? null : selection.entity, stats?.upgrades ?? []);
      tower.update(stats, upgrades.previewed);
      const tagsHidden = stats === null;
      if (tags.hidden !== tagsHidden) tags.hidden = tagsHidden;
      const starterHidden = stats?.starter !== true;
      if (starter.hidden !== starterHidden) starter.hidden = starterHidden;
      const tierText = stats === null ? '' : tierName(stats.level);
      if (tier.textContent !== tierText) tier.textContent = tierText;
      const fogHidden = stats === null;
      if (fogNote.hidden !== fogHidden) fogNote.hidden = fogHidden;
      const targetingText = stats === null ? null : TARGETING_LINES[stats.targeting];
      const targetingHidden = targetingText === null;
      if (targetingNote.hidden !== targetingHidden) targetingNote.hidden = targetingHidden;
      if (targetingText !== null && targetingNote.textContent !== targetingText) targetingNote.textContent = targetingText;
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

interface UpgradeButtons {
  readonly element: HTMLElement;
  /** The upgrade whose button is hovered or focused, as the latest `update` reported it; null when none is. */
  readonly previewed: UpgradeView | null;
  readonly rangePreview: RangePreview | null;
  /** `entity` is the shown tower, or null when no tower is shown; one button per entry of `upgrades`, or `Max tier` when it's empty. */
  update(entity: Entity | null, upgrades: readonly UpgradeView[]): void;
}

/**
 * `Upgrade to tier 2 · <coin> 60`, one per upgrade the sim offers (#612): sends `upgradeTower`, which the sim checks again.
 * Disabled whenever the sim's own `check` refuses, so it enables the frame gold reaches the cost.
 * Hovering or focusing one previews it: the stat rows read `old → new`, and `rangePreview` holds its range for render.
 * A tower with no upgrade left gets a `Max tier` line instead (#631).
 */
function createUpgradeButtons(send: (command: Command) => void): UpgradeButtons {
  const element = document.createElement('div');
  element.className = 'selection-panel-upgrades';
  element.hidden = true;
  // Plain text where the button was, so the top tier reads as finished, not as a button gone missing (playtest #625).
  const maxTier = document.createElement('p');
  maxTier.className = 'selection-panel-max-tier';
  maxTier.setAttribute('data-testid', 'tower-max-tier');
  maxTier.textContent = 'Max tier';
  maxTier.hidden = true;
  element.append(maxTier);

  let entity: Entity | null = null;
  let views: readonly UpgradeView[] = [];
  let buttons: readonly UpgradeButton[] = [];
  let hovered: TowerTierId | null = null;
  let previewed: UpgradeView | null = null;
  let rangePreview: RangePreview | null = null;

  // Called on every update and on pointer and focus events between frames, so render sees a hover the frame it happens.
  function refresh(): void {
    previewed = hovered === null ? null : (views.find((view) => view.to === hovered) ?? null);
    if (previewed === null) hovered = null;
    if (entity === null || previewed === null) {
      rangePreview = null;
      return;
    }
    // Kept while unchanged, so a reader comparing frames sees the same object.
    if (rangePreview?.entity !== entity || rangePreview.range !== previewed.range) {
      rangePreview = { entity, range: previewed.range };
    }
  }

  const events: UpgradeButtonEvents = {
    preview(to) {
      hovered = to;
      refresh();
    },
    unpreview(to) {
      if (hovered !== to) return;
      hovered = null;
      refresh();
    },
    press(to) {
      if (entity === null) return;
      send({ type: 'upgradeTower', entity, to });
    },
  };

  return {
    element,
    get previewed() {
      return previewed;
    },
    get rangePreview() {
      return rangePreview;
    },
    update(next, upgrades) {
      // A preview belongs to the tower it was hovered on.
      if (next !== entity) hovered = null;
      entity = next;
      views = next === null ? [] : upgrades;
      if (buttons.length !== views.length || buttons.some((button, i) => button.to !== views[i]?.to)) {
        // New buttons: none of them is hovered or focused yet, even one for the same upgrade.
        hovered = null;
        for (const button of buttons) button.button.remove();
        buttons = views.map((view) => createUpgradeButton(view, events));
        element.append(...buttons.map((button) => button.button));
      }
      for (const [i, button] of buttons.entries()) {
        const view = views[i];
        if (view !== undefined) button.update(view);
      }
      const maxTierHidden = next === null || views.length > 0;
      if (maxTier.hidden !== maxTierHidden) maxTier.hidden = maxTierHidden;
      const hidden = next === null;
      if (element.hidden !== hidden) element.hidden = hidden;
      refresh();
    },
  };
}

interface UpgradeButtonEvents {
  preview(to: TowerTierId): void;
  unpreview(to: TowerTierId): void;
  press(to: TowerTierId): void;
}

interface UpgradeButton {
  readonly to: TowerTierId;
  readonly button: HTMLButtonElement;
  update(view: UpgradeView): void;
}

function createUpgradeButton({ to, level }: UpgradeView, events: UpgradeButtonEvents): UpgradeButton {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'selection-panel-build';
  button.setAttribute('data-testid', 'tower-upgrade');
  button.dataset['to'] = to;
  const cost = createCost('gold');
  cost.element.setAttribute('data-testid', 'tower-upgrade-cost');
  const locked = document.createElement('span');
  locked.hidden = true;
  button.append(`Upgrade to ${tierName(level).toLowerCase()} · `, cost.element, locked);

  button.addEventListener('click', (event) => {
    // As the Build button: no listener outside the panel may read this as a map click.
    event.stopPropagation();
    if (button.disabled) return;
    events.press(to);
  });
  // Enter and Space press the button; window listeners (pan keys, hotkeys) must not also act on them.
  button.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') event.stopPropagation();
  });
  // Hover works on a disabled button too, so a player short of gold still sees what the upgrade gives.
  button.addEventListener('pointerenter', () => events.preview(to));
  button.addEventListener('pointerleave', () => events.unpreview(to));
  button.addEventListener('focus', () => events.preview(to));
  button.addEventListener('blur', () => events.unpreview(to));

  return {
    to,
    button,
    update(view) {
      cost.set(view.cost);
      const reason = view.check.ok ? null : view.check.reason;
      const isLocked = reason === 'locked';
      if (cost.element.hidden !== isLocked) cost.element.hidden = isLocked;
      if (locked.hidden === isLocked) locked.hidden = !isLocked;
      // Empty, not only hidden, while unlocked, so the button's text is its label and cost.
      const lockedText = isLocked ? 'Locked' : '';
      if (locked.textContent !== lockedText) locked.textContent = lockedText;
      const short = reason === 'gold';
      if ((cost.element.dataset['short'] === 'true') !== short) {
        if (short) cost.element.dataset['short'] = 'true';
        else delete cost.element.dataset['short'];
      }
      const disabled = reason !== null;
      if (button.disabled !== disabled) button.disabled = disabled;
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
  if (stats !== null) return `${TOWER_TYPE_NAMES[stats.type]} tower`;
  if (enemy !== null) return ENEMY_NAMES[enemy.type];
  if (mine !== null) return `${RESOURCE_NAMES[mine.resource]} Mine`;
  if (deposit !== null) return `${RESOURCE_NAMES[deposit.resource]} Deposit`;
  return null;
}

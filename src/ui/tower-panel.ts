import type { TowerStatsView } from '../sim/index.ts';

export interface TowerPanelView {
  /** Call once per frame with `selectSelection(world)?.stats ?? null`; touches the DOM only when something changed. */
  update(stats: TowerStatsView | null): void;
}

const ROWS = [
  { key: 'kills', label: 'Kills', format: (s: TowerStatsView) => String(Math.floor(s.kills)) },
  { key: 'damage-dealt', label: 'Damage dealt', format: (s: TowerStatsView) => String(Math.floor(s.damageDealt)) },
  { key: 'damage', label: 'Damage', format: (s: TowerStatsView) => String(s.damage) },
  { key: 'fire-rate', label: 'Fire rate', format: (s: TowerStatsView) => `${s.shotsPerSecond.toFixed(1)}/s` },
  { key: 'range', label: 'Range', format: (s: TowerStatsView) => s.range.toFixed(1) },
] as const;

/** Selected tower's stats in the lower-right corner; hidden unless the selection is a tower. Never touches the world. */
export function createTowerPanel(root: HTMLElement): TowerPanelView {
  // Interactive so a click on the panel doesn't fall through and change the selection under it.
  const panel = document.createElement('section');
  panel.className = 'tower-panel ui-interactive';
  panel.setAttribute('data-testid', 'tower-panel');
  panel.setAttribute('aria-labelledby', 'tower-panel-title');
  panel.hidden = true;

  const title = document.createElement('h2');
  title.id = 'tower-panel-title';
  title.className = 'tower-panel-title';
  title.textContent = 'Tower';

  const list = document.createElement('dl');
  list.className = 'tower-panel-stats';
  const values = ROWS.map(({ key, label, format }) => {
    const term = document.createElement('dt');
    term.textContent = label;
    const value = document.createElement('dd');
    value.setAttribute('data-testid', `tower-${key}`);
    list.append(term, value);
    return { value, format };
  });

  panel.append(title, list);
  root.append(panel);

  return {
    update(stats) {
      const hidden = stats === null;
      if (panel.hidden !== hidden) panel.hidden = hidden;
      if (stats === null) return;
      for (const { value, format } of values) {
        const text = format(stats);
        if (value.textContent !== text) value.textContent = text;
      }
    },
  };
}

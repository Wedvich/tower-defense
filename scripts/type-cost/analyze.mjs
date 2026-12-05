/**
 * Pure helpers for the type-cost scripts (#326): parse `tsc --extendedDiagnostics` output, and find the hot spots
 * in a `tsc --generateTrace` trace. No I/O here, so the tests can feed them fixtures.
 */

/** Numbers `pnpm typecheck:stats` prints, keyed by the label tsc prints them under. */
export const STAT_LABELS = {
  files: 'Files',
  types: 'Types',
  instantiations: 'Instantiations',
  memoryKb: 'Memory used',
  checkSeconds: 'Check time',
  totalSeconds: 'Total time',
};

/**
 * Reads the numbers out of `--extendedDiagnostics` output ("Types: 32282", "Memory used: 88417K",
 * "Check time: 0.055s"). Labels tsc didn't print are left out.
 * @param {string} text
 * @returns {Record<string, number>} keyed like STAT_LABELS
 */
export function parseDiagnostics(text) {
  /** @type {Record<string, number>} */
  const stats = {};
  for (const [key, label] of Object.entries(STAT_LABELS)) {
    const match = new RegExp(`^${label}:\\s+([\\d.]+)`, 'm').exec(text);
    if (match?.[1] !== undefined) stats[key] = Number(match[1]);
  }
  return stats;
}

/**
 * Turns a byte offset into a 1-based line and column, skipping the whitespace and comments the trace's `pos` includes
 * before the node's first token.
 * @param {string} source
 * @param {number} pos
 * @returns {{ line: number, column: number }}
 */
export function lineAndColumn(source, pos) {
  let i = pos;
  while (i < source.length) {
    if (/\s/.test(source[i] ?? '')) {
      i++;
    } else if (source.startsWith('//', i)) {
      const end = source.indexOf('\n', i);
      i = end === -1 ? source.length : end + 1;
    } else if (source.startsWith('/*', i)) {
      const end = source.indexOf('*/', i + 2);
      i = end === -1 ? source.length : end + 2;
    } else {
      break;
    }
  }
  const before = source.slice(0, i);
  const lineStart = before.lastIndexOf('\n') + 1;
  return { line: before.split('\n').length, column: i - lineStart + 1 };
}

const FOCUS_SHARE = 0.8;

/**
 * @typedef {{ ph: string, cat?: string, name: string, ts: number, dur?: number, tid?: number, args?: Record<string, unknown> }} TraceEvent
 * @typedef {{ id: number, symbolName?: string, intrinsicName?: string, display?: string, unionTypes?: number[],
 *   firstDeclaration?: { path: string, start: { line: number, character: number } } }} TraceType
 * @typedef {{ name: string, ms: number, path: string, pos: number, end: number,
 *   relation?: { ms: number, sourceId: number, targetId: number } }} HotSpot
 */

/**
 * The `n` most expensive checker spans in a trace, by duration. A span inside an already-listed span is skipped, so one
 * slow expression shows up once rather than once per enclosing node. Each hot spot carries the slowest type
 * relation (assignability check) inside it, if any, as the likely culprit type.
 * @param {TraceEvent[]} events
 * @param {number} n
 * @returns {HotSpot[]}
 */
export function hotSpots(events, n) {
  const spans = events.filter(
    (e) => e.ph === 'X' && e.cat === 'check' && typeof e.args?.['path'] === 'string' && e.dur !== undefined,
  );
  const relations = events.filter((e) => e.ph === 'X' && e.name === 'structuredTypeRelatedTo' && e.dur !== undefined);
  const byDuration = [...spans].sort((a, b) => (b.dur ?? 0) - (a.dur ?? 0));

  /** @type {TraceEvent[]} */
  const picked = [];
  for (const span of byDuration) {
    if (picked.length === n) break;
    if (picked.some((p) => overlaps(p, span))) continue;
    picked.push(span);
  }

  return picked.map((span) => {
    // Point at the innermost node that still holds most of the time: a slow `const x = (() => { ... })()` is really
    // one expression inside it.
    const at = spans
      .filter((s) => contains(span, s) && (s.dur ?? 0) >= FOCUS_SHARE * (span.dur ?? 0))
      .sort((a, b) => (a.dur ?? 0) - (b.dur ?? 0))[0] ?? span;
    const inside = relations.filter((r) => contains(span, r)).sort((a, b) => (b.dur ?? 0) - (a.dur ?? 0))[0];
    /** @type {HotSpot} */
    const spot = {
      name: at.name,
      ms: (span.dur ?? 0) / 1000,
      path: String(at.args?.['path']),
      pos: Number(at.args?.['pos']),
      end: Number(at.args?.['end']),
    };
    if (inside === undefined) return spot;
    return {
      ...spot,
      relation: {
        ms: (inside.dur ?? 0) / 1000,
        sourceId: Number(inside.args?.['sourceId']),
        targetId: Number(inside.args?.['targetId']),
      },
    };
  });
}

/**
 * Per-file check time in ms, slowest first, from the `checkSourceFile` begin/end pairs.
 * @param {TraceEvent[]} events
 * @returns {{ path: string, ms: number }[]}
 */
export function fileCheckTimes(events) {
  /** @type {Map<string, number>} */
  const open = new Map();
  /** @type {{ path: string, ms: number }[]} */
  const files = [];
  for (const e of events) {
    if (e.name !== 'checkSourceFile') continue;
    const path = String(e.args?.['path']);
    if (e.ph === 'B') open.set(path, e.ts);
    const start = open.get(path);
    if (e.ph === 'E' && start !== undefined) files.push({ path, ms: (e.ts - start) / 1000 });
  }
  return files.sort((a, b) => b.ms - a.ms);
}

const UNION_MEMBERS_SHOWN = 4;

/**
 * A short name for a type from `types.json` and where it's declared. An unnamed union is named by its members, looked
 * up with `lookup`; anything else unnamed falls back to its display text, then its id.
 * @param {TraceType | undefined} type
 * @param {(id: number) => TraceType | undefined} [lookup]
 * @returns {string}
 */
export function typeLabel(type, lookup = () => undefined) {
  if (type === undefined) return '(unknown type)';
  const name = type.symbolName ?? type.intrinsicName ?? type.display ?? unionName(type, lookup) ?? `type #${type.id}`;
  const decl = type.firstDeclaration;
  return decl === undefined ? name : `${name} (${decl.path}:${decl.start.line})`;
}

/** @param {TraceType} type @param {(id: number) => TraceType | undefined} lookup */
function unionName(type, lookup) {
  const members = type.unionTypes ?? [];
  if (members.length === 0) return undefined;
  const names = members.slice(0, UNION_MEMBERS_SHOWN).map((id) => {
    const member = lookup(id);
    return member?.symbolName ?? member?.intrinsicName ?? `#${id}`;
  });
  const more = members.length - names.length;
  return names.join(' | ') + (more > 0 ? ` | … ${more} more` : '');
}

/** @param {TraceEvent} a @param {TraceEvent} b */
function contains(a, b) {
  return a.tid === b.tid && b.ts >= a.ts && b.ts + (b.dur ?? 0) <= a.ts + (a.dur ?? 0);
}

/** @param {TraceEvent} a @param {TraceEvent} b */
function overlaps(a, b) {
  return contains(a, b) || contains(b, a);
}

/**
 * The Type cost CI job's limits (#534, chosen on #326). A count fails only when it grows past both: the share scales
 * with the code, and the floor keeps a small project like sim from tripping on ordinary additions.
 */
export const TYPE_COST_LIMITS = { metrics: ['types', 'instantiations'], maxGrowthShare: 0.25, maxGrowthCount: 2000 };

/**
 * @typedef {{ project: string } & Record<string, number>} ProjectCounts
 * @typedef {{ project: string, metric: string, base: number | undefined, head: number | undefined, over: boolean }} CountChange
 * @typedef {{ status: 'pass' | 'fail' | 'overridden', over: CountChange[] }} Verdict
 */

/**
 * One row per project and metric, in the head's project order, then projects only the base has. A project on one side
 * only is listed with the other count undefined and never fails.
 * @param {ProjectCounts[]} base
 * @param {ProjectCounts[]} head
 * @returns {CountChange[]}
 * @throws if a project on either side lacks a metric: a tsc release that renames or drops a diagnostics line would
 *   otherwise make that metric pass quietly forever, and the label can't override it.
 */
export function compareCounts(base, head) {
  const missing = [...missingMetrics('base', base), ...missingMetrics('head', head)];
  if (missing.length > 0) throw new Error(missing.join('\n'));
  const projects = [...new Set([...head, ...base].map((p) => p.project))];
  return projects.flatMap((project) => {
    const before = base.find((p) => p.project === project);
    const after = head.find((p) => p.project === project);
    return TYPE_COST_LIMITS.metrics.map((metric) => {
      const b = before?.[metric];
      const h = after?.[metric];
      const growth = b === undefined || h === undefined ? 0 : h - b;
      const over =
        b !== undefined &&
        growth > TYPE_COST_LIMITS.maxGrowthCount &&
        growth > b * TYPE_COST_LIMITS.maxGrowthShare;
      return { project, metric, base: b, head: h, over };
    });
  });
}

/**
 * @param {'base' | 'head'} side
 * @param {ProjectCounts[]} projects
 */
function missingMetrics(side, projects) {
  return projects.flatMap(({ project, ...counts }) =>
    TYPE_COST_LIMITS.metrics
      .filter((metric) => typeof counts[metric] !== 'number' || Number.isNaN(counts[metric]))
      .map(
        (metric) =>
          `${side}: tsc printed no "${STAT_LABELS[metric]}" count for ${project}, so its ${metric} can't be compared. ` +
          'Check the --extendedDiagnostics labels in STAT_LABELS (scripts/type-cost/analyze.mjs).',
      ),
  );
}

/**
 * @param {CountChange[]} changes
 * @param {{ accepted: boolean }} options whether the PR has the `type-cost:accepted` label
 * @returns {Verdict}
 */
export function typeCostVerdict(changes, { accepted }) {
  const over = changes.filter((c) => c.over);
  if (over.length === 0) return { status: 'pass', over };
  return { status: accepted ? 'overridden' : 'fail', over };
}

/**
 * The line a failing count gets, naming the project, the metric, both counts and the change.
 * @param {CountChange} change
 * @returns {string}
 */
export function describeChange(change) {
  const { project, metric, base, head } = change;
  return `${project}: ${metric} went from ${count(base)} to ${count(head)} (${changeText(change)})`;
}

/** @param {CountChange} change */
function changeText({ base, head }) {
  if (base === undefined) return 'new project';
  if (head === undefined) return 'project removed';
  const growth = head - base;
  const sign = growth >= 0 ? '+' : '−';
  const share = base === 0 ? '' : `, ${sign}${((Math.abs(growth) / base) * 100).toFixed(1)}%`;
  return `${sign}${count(Math.abs(growth))}${share}`;
}

/**
 * Markdown for the job summary: the verdict, then every count before and after.
 * @param {CountChange[]} changes
 * @param {Verdict} verdict
 * @returns {string}
 */
export function typeCostReport(changes, verdict) {
  const limits = `more than +${TYPE_COST_LIMITS.maxGrowthShare * 100}% and more than +${count(TYPE_COST_LIMITS.maxGrowthCount)}`;
  const headline = {
    pass: `No project's types or instantiations grew by ${limits}.`,
    fail: `Type cost grew by ${limits}. Find the type with docs/TYPE-COST.md; if the growth is expected, the tech lead adds the \`type-cost:accepted\` label.`,
    overridden: `Type cost grew by ${limits}, but the PR has the \`type-cost:accepted\` label, so this passes (overridden).`,
  }[verdict.status];
  const rows = changes.map(
    (c) => `| ${c.project} | ${c.metric} | ${count(c.base)} | ${count(c.head)} | ${changeText(c)} | ${c.over ? '**over**' : ''} |`,
  );
  return [
    `## Type cost: ${verdict.status}`,
    '',
    headline,
    '',
    '| project | metric | base | head | change | |',
    '|---|---|---|---|---|---|',
    ...rows,
    '',
  ].join('\n');
}

/** @param {number | undefined} n */
function count(n) {
  return n === undefined ? '–' : n.toLocaleString('en-US');
}

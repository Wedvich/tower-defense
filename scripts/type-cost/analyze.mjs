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

import { describe, expect, it } from 'vitest';
import { fileCheckTimes, hotSpots, lineAndColumn, parseDiagnostics, typeLabel } from './analyze.mjs';

describe('parseDiagnostics', () => {
  it('reads TS 7 --extendedDiagnostics output', () => {
    const text = [
      'Files:             106',
      'Types:            7564',
      'Instantiations:   6495',
      'Memory used:    16820K',
      'Check time:     0.051s',
      'Total time:     0.122s',
    ].join('\n');
    expect(parseDiagnostics(text)).toEqual({
      files: 106,
      types: 7564,
      instantiations: 6495,
      memoryKb: 16820,
      checkSeconds: 0.051,
      totalSeconds: 0.122,
    });
  });

  it('leaves out numbers tsc did not print, and ignores error output around them', () => {
    expect(parseDiagnostics("src/a.ts(1,7): error TS2322: Type 'string' is not assignable.\nTypes: 12\n")).toEqual({
      types: 12,
    });
    expect(parseDiagnostics('')).toEqual({});
  });
});

describe('lineAndColumn', () => {
  it('skips the leading whitespace and comments a trace position includes', () => {
    const source = 'const a = 1;\n  // note\n  /* block */ foo();\n';
    expect(lineAndColumn(source, 12)).toEqual({ line: 3, column: 15 });
  });

  it('counts from 1 at the start of the file', () => {
    expect(lineAndColumn('x', 0)).toEqual({ line: 1, column: 1 });
  });
});

/** A complete ("X") checker event, microseconds like a real trace. */
function span(name, ts, dur, pos, extra = {}) {
  return { ph: 'X', cat: 'check', name, ts, dur, tid: 1, args: { path: '/repo/src/a.ts', pos, end: pos + 10 }, ...extra };
}

function relation(ts, dur, sourceId, targetId) {
  return { ph: 'X', cat: 'checkTypes', name: 'structuredTypeRelatedTo', ts, dur, tid: 1, args: { sourceId, targetId } };
}

describe('hotSpots', () => {
  const events = [
    // A slow declaration whose time is almost all one expression, which is almost all one type relation.
    span('checkVariableDeclaration', 1000, 20_000, 100),
    span('checkExpression', 1100, 19_000, 140),
    relation(1200, 18_000, 7, 8),
    // A smaller expression elsewhere in the same declaration's time range is folded into it.
    span('checkExpression', 15_000, 2000, 300),
    // Separate, cheaper spans.
    span('checkExpression', 30_000, 5000, 500),
    span('checkDeferredNode', 40_000, 1000, 600),
    // Not a checker span, so never a hot spot however long.
    { ph: 'X', cat: 'parse', name: 'createSourceFile', ts: 50_000, dur: 90_000, tid: 1, args: { path: '/repo/src/b.ts' } },
  ];

  it('lists the slowest spans once each, pointing at the innermost node that holds the time', () => {
    const spots = hotSpots(events, 5);
    expect(spots.map((s) => [s.name, s.ms, s.pos])).toEqual([
      ['checkExpression', 20, 140],
      ['checkExpression', 5, 500],
      ['checkDeferredNode', 1, 600],
    ]);
    expect(spots[0]?.relation).toEqual({ ms: 18, sourceId: 7, targetId: 8 });
    expect(spots[1]?.relation).toBeUndefined();
  });

  it('stops at n', () => {
    expect(hotSpots(events, 1)).toHaveLength(1);
  });

  it("doesn't fold spans on other threads into each other", () => {
    const spots = hotSpots([span('checkExpression', 0, 10_000, 1), span('checkExpression', 100, 5000, 2, { tid: 2 })], 5);
    expect(spots.map((s) => s.pos)).toEqual([1, 2]);
  });
});

describe('fileCheckTimes', () => {
  it('pairs begin and end events per file, slowest first', () => {
    const file = (ph, ts, path) => ({ ph, cat: 'check', name: 'checkSourceFile', ts, args: { path } });
    const events = [file('B', 0, 'a.ts'), file('E', 3000, 'a.ts'), file('B', 3000, 'b.ts'), file('E', 10_000, 'b.ts')];
    expect(fileCheckTimes(events)).toEqual([
      { path: 'b.ts', ms: 7 },
      { path: 'a.ts', ms: 3 },
    ]);
  });
});

describe('typeLabel', () => {
  it('names a type and where it is declared', () => {
    const type = { id: 5, symbolName: 'TypedArray', firstDeclaration: { path: 'three.d.ts', start: { line: 4, character: 1 } } };
    expect(typeLabel(type)).toBe('TypedArray (three.d.ts:4)');
    expect(typeLabel({ id: 6, intrinsicName: 'string' })).toBe('string');
    expect(typeLabel({ id: 7 })).toBe('type #7');
    expect(typeLabel(undefined)).toBe('(unknown type)');
  });

  it('names an unnamed union by its members', () => {
    const types = new Map([
      [1, { id: 1, symbolName: 'Mesh' }],
      [2, { id: 2, symbolName: 'Line' }],
      [3, { id: 3, intrinsicName: 'undefined' }],
    ]);
    const lookup = (id) => types.get(id);
    expect(typeLabel({ id: 9, unionTypes: [1, 2, 3] }, lookup)).toBe('Mesh | Line | undefined');
    expect(typeLabel({ id: 9, unionTypes: [1, 2, 3, 1, 2, 4] }, lookup)).toBe('Mesh | Line | undefined | Mesh | … 2 more');
    expect(typeLabel({ id: 9, unionTypes: [42] }, lookup)).toBe('#42');
  });
});

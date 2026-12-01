import { describe, expect, it } from 'vitest';
import { DEFAULT_ROUNDS, DEFAULT_RUNS, fewRunsWarning, formatComparison } from './compare.mjs';
import { summarize } from './stats.mjs';

// Shaped like #190's WebKit ×4 frames: each run's p95 lands in a fast (~6.8 ms) or a slow (~9.8 ms) mode, while p50 and
// p99 stay put. Blocks are two runs each, as in a default `run.mjs --base` (8 runs in 4 rounds).
const FAST = 6.8;
const SLOW = 9.8;
const P50 = 4.6;
const P99 = 11.1;
const SIM = 0.25;

/** Per-run values for blocks given as their p95 modes, e.g. ['slow', 'fast', …]; a little jitter, same on each side. */
function runs(blocks, value) {
  return blocks.flatMap((mode, block) => [0, 1].map((run) => value(mode) * (1 + ((block + run) % 3) * 0.002)));
}

function frames(blocks, scale) {
  const perRun = {
    p50PerRun: summarize(runs(blocks, () => P50 * scale)),
    p95PerRun: summarize(runs(blocks, (mode) => (mode === 'slow' ? SLOW : FAST) * scale)),
    p99PerRun: summarize(runs(blocks, () => P99 * scale)),
  };
  return { p50: perRun.p50PerRun.median, p95: perRun.p95PerRun.median, p99: perRun.p99PerRun.median, ...perRun };
}

/** A result file with every engine given the same synthetic data; `scale` multiplies frames, `sim` the sim time. */
function result(blocks, { scale = 1, sim = 1, config = {} } = {}) {
  const engine = {
    sim: { msPerTick: summarize(runs(blocks, () => SIM * sim)) },
    frames: { x1: frames(blocks, scale), x4: frames(blocks, scale) },
  };
  return {
    git: { sha: 'abc1234', dirty: false },
    config: { runs: 8, rounds: 4, warmup: 1, ticks: 1200, frames: 300, ...config },
    engines: { chromium: engine, firefox: engine, webkit: engine },
  };
}

/** Parsed table rows as { engine, metric, change, verdict }. */
function rows(text) {
  return text
    .split('\n')
    .filter((line) => /^\| (chromium|firefox|webkit) \|/.test(line))
    .map((line) => line.split('|').slice(1, -1).map((cell) => cell.trim()))
    .map(([engine, metric, , , change, , verdict]) => ({ engine, metric, change, verdict }));
}

const verdict = (text, engine, metric) => rows(text).find((row) => row.engine === engine && row.metric === metric)?.verdict;

describe('tail rows in a paired comparison', () => {
  it('stay neutral when only the p95 mode mix flips between sides', () => {
    const before = result(['slow', 'slow', 'fast', 'slow']);
    const after = result(['fast', 'slow', 'fast', 'fast']);
    const { text, failing } = formatComparison(before, after, { paired: true });

    expect(failing).toBe(0);
    const p95 = rows(text).filter((row) => row.metric.includes('p95'));
    expect(p95).toHaveLength(6);
    // The medians differ by the full gap between the modes: what #190 saw as +19.5% and −19.6%.
    for (const row of p95) expect(row.verdict).toBe('not judged');
    expect(Math.abs(Number.parseFloat(p95[0].change))).toBeGreaterThan(30);
    for (const row of rows(text).filter((row) => row.metric.includes('p99'))) expect(row.verdict).toBe('neutral');
  });

  // The smallest change each engine's p99 rows flag is their floor: just above it is a regression, just below neutral.
  // Literal, not read from FLOORS: README and #191 state these numbers, so changing a floor must change this test too.
  const P99_FLOORS = { chromium: 0.06, firefox: 0.17, webkit: 0.08 };
  for (const [engine, p99] of Object.entries(P99_FLOORS)) {
    it(`flag a change of more than ${p99 * 100}% in ${engine} when both modes move`, () => {
      const blocks = ['slow', 'fast', 'fast', 'slow'];
      const over = formatComparison(result(blocks), result(blocks, { scale: 1 + p99 + 0.01 }), { paired: true });
      const under = formatComparison(result(blocks), result(blocks, { scale: 1 + p99 - 0.01 }), { paired: true });
      const faster = formatComparison(result(blocks), result(blocks, { scale: 1 - p99 - 0.01 }), { paired: true });

      for (const speed of ['×1', '×4']) {
        expect(verdict(over.text, engine, `frame ${speed} p99 ms`)).toBe('**regression**');
        expect(verdict(under.text, engine, `frame ${speed} p99 ms`)).toBe('neutral');
        expect(verdict(faster.text, engine, `frame ${speed} p99 ms`)).toBe('win');
        expect(verdict(over.text, engine, `frame ${speed} p95 ms`)).toBe('not judged');
      }
    });
  }
});

describe('sim floors', () => {
  it('judge the same +10% Firefox sim change neutral when paired and a regression when unpaired', () => {
    const blocks = ['fast', 'fast', 'fast', 'fast'];
    const before = result(blocks);
    const after = result(blocks, { sim: 1.1 });

    const paired = formatComparison(before, after, { paired: true });
    const unpaired = formatComparison(before, after, { paired: false });

    expect(verdict(paired.text, 'firefox', 'sim ms/tick')).toBe('neutral');
    expect(verdict(unpaired.text, 'firefox', 'sim ms/tick')).toBe('**regression**');
    // Engines without their own unpaired floor use the paired one in both cases.
    expect(verdict(unpaired.text, 'chromium', 'sim ms/tick')).toBe('**regression**');
    const small = formatComparison(before, result(blocks, { sim: 1.05 }), { paired: false });
    expect(verdict(small.text, 'chromium', 'sim ms/tick')).toBe('neutral');
  });
});

describe('fewRunsWarning', () => {
  it('warns below the default runs per block and not at it', () => {
    expect(fewRunsWarning({ runs: DEFAULT_RUNS.paired, rounds: DEFAULT_ROUNDS }, { paired: true })).toBeUndefined();
    expect(fewRunsWarning({ runs: 2, rounds: 2 }, { paired: true })).toMatch(/2 runs, 1 per block \(default 2 per block\)/);
    expect(fewRunsWarning({ runs: DEFAULT_RUNS.single, rounds: 1 }, { paired: false })).toBeUndefined();
    expect(fewRunsWarning({ runs: 3, rounds: 1 }, { paired: false })).toMatch(/3 runs \(default 9\)/);
  });
});

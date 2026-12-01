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
// Firefox's sim page-load modes (#186): every run in a block shares its page load's mode.
const SIM_SLOW = 0.27;
const SIM_FAST = 0.23;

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

/**
 * A result file with every engine given the same synthetic data; `scale` multiplies frames, `sim` the sim time.
 * `simModes` gives Firefox's sim a mode per block, e.g. ['slow', 'fast', …]; without it, its sim is flat like the others'.
 */
function result(blocks, { scale = 1, sim = 1, simModes, config = {} } = {}) {
  const engine = (simRuns) => ({
    sim: { msPerTick: summarize(simRuns) },
    frames: { x1: frames(blocks, scale), x4: frames(blocks, scale) },
  });
  const flat = runs(blocks, () => SIM * sim);
  const firefox = simModes ? runs(simModes, (mode) => (mode === 'slow' ? SIM_SLOW : SIM_FAST) * sim) : flat;
  return {
    git: { sha: 'abc1234', dirty: false },
    config: { runs: 8, rounds: 4, warmup: 1, ticks: 1200, frames: 300, ...config },
    engines: { chromium: engine(flat), firefox: engine(firefox), webkit: engine(flat) },
  };
}

/** Parsed table rows as { engine, metric, before, after, change, threshold, verdict }. */
function rows(text) {
  return text
    .split('\n')
    .filter((line) => /^\| (chromium|firefox|webkit) \|/.test(line))
    .map((line) => line.split('|').slice(1, -1).map((cell) => cell.trim()))
    .map(([engine, metric, before, after, change, threshold, verdict]) => ({ engine, metric, before, after, change, threshold, verdict }));
}

/** The row whose metric starts with `metric`: Firefox's paired sim row names the mode it compared after the metric. */
const row = (text, engine, metric) => rows(text).find((r) => r.engine === engine && r.metric.startsWith(metric));
const verdict = (text, engine, metric) => row(text, engine, metric)?.verdict;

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
  // The smallest sim change each floor flags. Literal, like P99_FLOORS: README states these numbers.
  it('flag Firefox above 10% paired and 5% unpaired, and Chromium above 7% in both', () => {
    const blocks = ['fast', 'fast', 'fast', 'fast'];
    const judge = (sim, paired) => formatComparison(result(blocks), result(blocks, { sim }), { paired }).text;

    expect(verdict(judge(1.09, true), 'firefox', 'sim ms/tick')).toBe('neutral');
    expect(verdict(judge(1.11, true), 'firefox', 'sim ms/tick')).toBe('**regression**');
    expect(verdict(judge(0.89, true), 'firefox', 'sim ms/tick')).toBe('win');
    expect(row(judge(1.11, true), 'firefox', 'sim ms/tick').threshold).toBe('±10.0%');
    expect(verdict(judge(1.04, false), 'firefox', 'sim ms/tick')).toBe('neutral');
    expect(verdict(judge(1.06, false), 'firefox', 'sim ms/tick')).toBe('**regression**');
    expect(row(judge(1.06, false), 'firefox', 'sim ms/tick').threshold).toBe('±5.0%');
    // Engines without their own unpaired floor use the paired one in both cases. +8% sits between Chromium's 7% and
    // the 10% fallback, so a lost floor fails here.
    for (const paired of [true, false]) {
      expect(verdict(judge(1.08, paired), 'chromium', 'sim ms/tick')).toBe('**regression**');
      expect(verdict(judge(1.06, paired), 'chromium', 'sim ms/tick')).toBe('neutral');
      expect(row(judge(1.08, paired), 'chromium', 'sim ms/tick').threshold).toBe('±7.0%');
    }
  });
});

describe('Firefox sim in a paired comparison', () => {
  const frameBlocks = ['fast', 'fast', 'fast', 'fast'];
  const judge = (beforeModes, afterModes, sim = 1) =>
    formatComparison(result(frameBlocks, { simModes: beforeModes }), result(frameBlocks, { simModes: afterModes, sim }), { paired: true });

  // Shapes seen in A/A runs: each side's first block slow, later blocks mostly fast, but a side can stick slow.
  const flips = [
    [['slow', 'slow', 'slow', 'fast'], ['slow', 'fast', 'fast', 'fast']], // PR #194: −13.1% on the medians
    [['slow', 'slow', 'slow', 'slow'], ['slow', 'fast', 'fast', 'fast']], // #186: "before" stuck slow
    [['slow', 'fast', 'fast', 'fast'], ['slow', 'slow', 'slow', 'fast']],
  ];

  it('stays neutral when only the mode mix differs between sides', () => {
    for (const [before, after] of flips) {
      const { text, failing } = judge(before, after);
      expect(failing).toBe(0);
      expect(verdict(text, 'firefox', 'sim ms/tick')).toBe('neutral');
    }
    // The plain medians are a whole mode gap apart, past the old 14% floor.
    const first = row(judge(...flips[0]).text, 'firefox', 'sim ms/tick');
    expect(Number(first.after) / Number(first.before) - 1).toBeLessThan(-0.14);
  });

  it('flags a move of both modes by more than 10%, whatever the mode mix', () => {
    const mixes = [
      [['slow', 'fast', 'fast', 'fast'], ['slow', 'fast', 'fast', 'fast']],
      [['slow', 'fast', 'fast', 'fast'], ['slow', 'slow', 'fast', 'fast']],
      [['slow', 'slow', 'slow', 'fast'], ['slow', 'fast', 'fast', 'fast']],
    ];
    for (const [before, after] of mixes) {
      expect(verdict(judge(before, after, 1.11).text, 'firefox', 'sim ms/tick')).toBe('**regression**');
      expect(verdict(judge(before, after, 1.09).text, 'firefox', 'sim ms/tick')).toBe('neutral');
      expect(verdict(judge(before, after, 0.89).text, 'firefox', 'sim ms/tick')).toBe('win');
    }
    // #148's 300 µs spin roughly doubled Firefox's sim time, and the slowed side ran in one mode throughout.
    const spin = formatComparison(
      result(frameBlocks, { simModes: ['slow', 'fast', 'fast', 'fast'] }),
      result(frameBlocks, { simModes: ['slow', 'slow', 'slow', 'slow'], sim: 2 }),
      { paired: true },
    );
    expect(verdict(spin.text, 'firefox', 'sim ms/tick')).toBe('**regression**');
  });

  it('cannot see a change smaller than the mode gap while one side is stuck in one mode', () => {
    // "before" stuck slow: +11% on "after" reads +11% against the slow mode and −5.4% against "before"'s only level in
    // the fast comparison. Within the mode gap, a stuck side can't be told from a change, so there is no verdict.
    const { text } = judge(['slow', 'slow', 'slow', 'slow'], ['slow', 'fast', 'fast', 'fast'], 1.11);
    expect(row(text, 'firefox', 'sim ms/tick')).toMatchObject({ metric: 'sim ms/tick (modes disagree)', verdict: 'neutral' });
  });
});

describe('fewRunsWarning', () => {
  it('warns below the default runs per block or rounds, and not at them', () => {
    expect(fewRunsWarning({ runs: DEFAULT_RUNS.paired, rounds: DEFAULT_ROUNDS }, { paired: true })).toBeUndefined();
    expect(fewRunsWarning({ runs: 2, rounds: 2 }, { paired: true })).toMatch(/2 runs in 2 rounds, 1 per block \(default 4 rounds, 2 per block\)/);
    // Enough runs per block, but fewer blocks for the Firefox sim modes.
    expect(fewRunsWarning({ runs: 4, rounds: 2 }, { paired: true })).toMatch(/4 runs in 2 rounds, 2 per block/);
    expect(fewRunsWarning({ runs: DEFAULT_RUNS.single, rounds: 1 }, { paired: false })).toBeUndefined();
    expect(fewRunsWarning({ runs: 3, rounds: 1 }, { paired: false })).toMatch(/3 runs \(default 9\)/);
  });
});

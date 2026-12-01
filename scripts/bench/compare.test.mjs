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
// Firefox's sim page-load modes (#186): every run in a block shares its page load's mode. The modes have been 11–17%
// apart; 12.5% by default here, inside MODE_BAND's reach if it were 0.16, so a band that merges the modes fails.
const SIM_SLOW = 0.27;
const SIM_GAP = 0.125;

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
 * `simModes` gives Firefox's sim a mode per block: 'slow', 'fast' (`gap` below slow), or a level in ms/tick for a block
 * in neither mode. `spread` multiplies each block's level, for blocks within a mode that differ, as real ones do.
 * Without `simModes`, Firefox's sim is flat like the others'.
 */
function result(blocks, { scale = 1, sim = 1, simModes, gap = SIM_GAP, spread = [], config = {} } = {}) {
  const engine = (simRuns) => ({
    sim: { msPerTick: summarize(simRuns) },
    frames: { x1: frames(blocks, scale), x4: frames(blocks, scale) },
  });
  const flat = runs(blocks, () => SIM * sim);
  const level = (mode) => (mode === 'slow' ? SIM_SLOW : mode === 'fast' ? SIM_SLOW / (1 + gap) : mode);
  const firefox = simModes ? runs(simModes.map((mode, block) => level(mode) * (spread[block] ?? 1)), (value) => value * sim) : flat;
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
  const judge = (beforeModes, afterModes, sim = 1, options = {}) =>
    formatComparison(
      result(frameBlocks, { simModes: beforeModes, ...options }),
      result(frameBlocks, { simModes: afterModes, sim, ...options }),
      { paired: true },
    );
  const usual = ['slow', 'fast', 'fast', 'fast'];

  it('stays neutral when only the mode mix differs between sides', () => {
    // Shapes seen in A/A runs: each side's first block slow, later blocks mostly fast.
    const flips = [
      [['slow', 'slow', 'slow', 'fast'], usual], // PR #194: −13.1% on the medians
      [usual, ['slow', 'slow', 'slow', 'fast']],
      [['slow', 'fast', 'slow', 'fast'], ['slow', 'slow', 'fast', 'fast']],
    ];
    for (const [before, after] of flips) {
      const { text, failing } = judge(before, after);
      expect(failing).toBe(0);
      expect(verdict(text, 'firefox', 'sim ms/tick')).toBe('neutral');
    }
    // The plain medians are a whole mode gap apart, past the floor.
    const { text } = formatComparison(result(frameBlocks, { simModes: flips[0][0] }), result(frameBlocks, { simModes: usual }), { paired: true });
    const medians = (file) => file.engines.firefox.sim.msPerTick.median;
    expect(medians(result(frameBlocks, { simModes: usual })) / medians(result(frameBlocks, { simModes: flips[0][0] })) - 1).toBeLessThan(-0.1);
    expect(row(text, 'firefox', 'sim ms/tick').metric).not.toContain('one mode');
  });

  it('flags a move of both modes by more than 10%, whatever the mode mix', () => {
    const mixes = [
      [usual, usual],
      [usual, ['slow', 'slow', 'fast', 'fast']],
      [['slow', 'slow', 'slow', 'fast'], usual],
    ];
    for (const [before, after] of mixes) {
      expect(verdict(judge(before, after, 1.11).text, 'firefox', 'sim ms/tick')).toBe('**regression**');
      expect(verdict(judge(before, after, 1.09).text, 'firefox', 'sim ms/tick')).toBe('neutral');
      expect(verdict(judge(before, after, 0.89).text, 'firefox', 'sim ms/tick')).toBe('win');
    }
    // #148's 300 µs spin roughly doubled Firefox's sim time, and the slowed side ran in one mode throughout.
    expect(verdict(judge(usual, ['slow', 'slow', 'slow', 'slow'], 2).text, 'firefox', 'sim ms/tick')).toBe('**regression**');
  });

  it('judges neither comparison alone when they disagree', () => {
    // One "after" block outside both modes, slower or faster, and a small change the other way: one comparison moves
    // past the floor, the other a little the opposite way.
    for (const [odd, sim] of [[0.36, 0.97], [0.2, 1.03]]) {
      const { text, failing } = judge(usual, ['slow', 'fast', 'fast', odd], sim);
      expect(failing).toBe(0);
      expect(row(text, 'firefox', 'sim ms/tick')).toMatchObject({ metric: 'sim ms/tick (modes disagree)', verdict: 'neutral' });
    }
  });

  it('asks for a rerun when a side stuck in one mode hides which mode it ran in', () => {
    // "before" stuck slow against the usual mix, with the full 17% gap and ±3% between blocks of one mode. Its one level
    // stands in for both modes, so the fast comparison is off by the gap: a +20% regression reads fast +1.6%.
    const stuck = { gap: 0.17, spread: [1.03, 0.97, 1, 1.02] };
    const slowOnly = ['slow', 'slow', 'slow', 'slow'];
    for (const sim of [1, 1.05, 1.11, 1.2]) {
      const { text, failing } = judge(slowOnly, usual, sim, stuck);
      expect(failing).toBeGreaterThan(0);
      expect(row(text, 'firefox', 'sim ms/tick')).toMatchObject({ metric: 'sim ms/tick (one mode: rerun)', verdict: 'one mode: rerun' });
    }
    // Past the floor in both comparisons, the change is real whichever mode the stuck side ran in.
    expect(row(judge(slowOnly, usual, 1.35, stuck).text, 'firefox', 'sim ms/tick')).toMatchObject({
      metric: 'sim ms/tick (one mode)',
      verdict: '**regression**',
    });
  });

  it('splits each side into its own rounds', () => {
    // "before" in 2 rounds of 4 runs, "after" in 4 of 2. Split by "before"'s rounds, "after" would look like one mode.
    const before = result(frameBlocks, { simModes: ['slow', 'slow', 'fast', 'fast'], config: { rounds: 2 } });
    const after = result(frameBlocks, { simModes: ['slow', 'fast', 'slow', 'fast'], sim: 1.03 });
    const { text } = formatComparison(before, after, { paired: true });
    expect(row(text, 'firefox', 'sim ms/tick')).toMatchObject({ metric: expect.stringMatching(/\((fast|slow) mode\)$/), verdict: 'neutral' });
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

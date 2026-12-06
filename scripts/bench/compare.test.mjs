import { describe, expect, it } from 'vitest';
import { DEFAULT_ROUNDS, DEFAULT_RUNS, fewRunsWarning, formatComparison } from './compare.mjs';
import { summarize } from './stats.mjs';

// Shaped like #190's WebKit ×4 frames: each run's p95 lands in a fast (~6.8 ms) or a slow (~9.8 ms) mode, while p50 and
// p99 stay put. Blocks are two runs each, as in a default `run.mjs --base` (8 runs in 4 rounds).
const FAST = 6.8;
const SLOW = 9.8;
const P50 = 4.6;
const P99 = 11.1;
// Phase tails per frame, shaped like Firefox ×4 before PR #197: sim + input + HUD and render (#198).
const NON_RENDER_P99 = 2.4;
const RENDER_P99 = 9.2;
const SIM = 0.25;
// Firefox's sim page-load modes (#186): every run in a block shares its page load's mode. The modes have been 11–17%
// apart; 12.5% by default here, inside MODE_BAND's reach if it were 0.16, so a band that merges the modes fails.
const SIM_SLOW = 0.27;
const SIM_GAP = 0.125;
/** The usual Firefox sim mode mix in a default paired run. A side with both modes, so neither looks stuck. */
const usual = ['slow', 'fast', 'fast', 'fast'];

/** Per-run values for blocks given as their p95 modes, e.g. ['slow', 'fast', …]; a little jitter, same on each side. */
function runs(blocks, value) {
  return blocks.flatMap((mode, block) => [0, 1].map((run) => value(mode) * (1 + ((block + run) % 3) * 0.002)));
}

/**
 * `scale` multiplies every frame metric. `render` multiplies the render tail and, with it, the whole-frame tail, as
 * GPU back-pressure did in PR #197; `nonRender` multiplies the sim + input + HUD tail alone. `stall` multiplies the
 * first run's sim + input + HUD p99 alone, and the pooled p99 follows it, as one stalled run's would.
 */
function frames(blocks, { scale, render, nonRender, stall }) {
  const nonRenderRuns = runs(blocks, () => NON_RENDER_P99 * scale * nonRender).map((value, i) => (i === 0 ? value * stall : value));
  const perRun = {
    p50PerRun: summarize(runs(blocks, () => P50 * scale)),
    p95PerRun: summarize(runs(blocks, (mode) => (mode === 'slow' ? SLOW : FAST) * scale)),
    p99PerRun: summarize(runs(blocks, () => P99 * scale * render)),
    phasesP99PerRun: {
      nonRender: summarize(nonRenderRuns),
      render: summarize(runs(blocks, () => RENDER_P99 * scale * render)),
    },
  };
  const phasesP99 = { nonRender: Math.max(...nonRenderRuns), render: perRun.phasesP99PerRun.render.median };
  return { p50: perRun.p50PerRun.median, p95: perRun.p95PerRun.median, p99: perRun.p99PerRun.median, phasesP99, ...perRun };
}

/**
 * A result file with every engine given the same synthetic data; `scale` multiplies frames (`render` and `nonRender`
 * their tails only, `stall` one run's, see `frames`), `sim` the sim time.
 * `simModes` gives Firefox's sim a mode per block: 'slow', 'fast' (`gap` below slow), or a level in ms/tick for a block
 * in neither mode. `spread` multiplies each block's level, for blocks within a mode that differ, as real ones do.
 * Without `simModes`, Firefox's sim is flat like the others'.
 */
function result(blocks, { scale = 1, render = 1, nonRender = 1, stall = 1, sim = 1, simModes, gap = SIM_GAP, spread = [], config = {} } = {}) {
  const tails = { scale, render, nonRender, stall };
  const engine = (simRuns) => ({
    sim: { msPerTick: summarize(simRuns) },
    frames: { x1: frames(blocks, tails), x4: frames(blocks, tails) },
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
    const before = result(['slow', 'slow', 'fast', 'slow'], { simModes: usual });
    const after = result(['fast', 'slow', 'fast', 'fast'], { simModes: usual });
    const { text, failing } = formatComparison(before, after, { paired: true });

    expect(failing).toBe(0);
    const p95 = rows(text).filter((row) => row.metric.includes('p95'));
    expect(p95).toHaveLength(6);
    // The medians differ by the full gap between the modes: what #190 saw as +19.5% and −19.6%.
    for (const row of p95) expect(row.verdict).toBe('not judged');
    expect(Math.abs(Number.parseFloat(p95[0].change))).toBeGreaterThan(30);
    for (const row of rows(text).filter((row) => row.metric.includes('p99 sim+input+camera+minimap+hud'))) expect(row.verdict).toBe('neutral');
  });

  // PR #197: Firefox's sim got 64% cheaper and its ×4 whole-frame p99 read +53%, all of it in render (#198).
  it('stay neutral when only the render tail rises', () => {
    const blocks = ['slow', 'fast', 'fast', 'slow'];
    const { text, failing } = formatComparison(result(blocks, { simModes: usual }), result(blocks, { simModes: usual, render: 1.53, nonRender: 0.8 }), { paired: true });

    expect(failing).toBe(0);
    for (const engine of ['chromium', 'firefox', 'webkit']) {
      for (const speed of ['×1', '×4']) {
        expect(row(text, engine, `frame ${speed} p99 ms`)).toMatchObject({ change: '+53.0%', verdict: 'not judged' });
        expect(row(text, engine, `frame ${speed} p99 render ms`)).toMatchObject({ change: '+53.0%', verdict: 'not judged' });
        expect(verdict(text, engine, `frame ${speed} p99 sim+input+camera+minimap+hud ms`)).toBe('win');
      }
    }
  });

  // The smallest change each engine's judged p99 rows flag is their floor: just above it is a regression, just below
  // neutral. Literal, not read from FLOORS: README and #198 state these numbers, so changing a floor must change this
  // test too.
  const P99_FLOORS = { chromium: 0.06, firefox: 0.15, webkit: 0.17 };
  for (const [engine, p99] of Object.entries(P99_FLOORS)) {
    it(`flag a sim + input + HUD tail change of more than ${p99 * 100}% in ${engine}, with render unchanged`, () => {
      const blocks = ['slow', 'fast', 'fast', 'slow'];
      const judge = (nonRender) => formatComparison(result(blocks), result(blocks, { nonRender }), { paired: true });
      const over = judge(1 + p99 + 0.005);
      const under = judge(1 + p99 - 0.005);
      const faster = judge(1 - p99 - 0.005);

      expect(over.failing).toBeGreaterThan(0);
      for (const speed of ['×1', '×4']) {
        const judged = `frame ${speed} p99 sim+input+camera+minimap+hud ms`;
        expect(verdict(over.text, engine, judged)).toBe('**regression**');
        expect(verdict(under.text, engine, judged)).toBe('neutral');
        expect(verdict(faster.text, engine, judged)).toBe('win');
        expect(verdict(over.text, engine, `frame ${speed} p99 ms`)).toBe('not judged');
        expect(verdict(over.text, engine, `frame ${speed} p95 ms`)).toBe('not judged');
      }
    });
  }

  it('judge the median of the runs, so one stalled run stays neutral', () => {
    // One "after" run's sim + input + HUD p99 triples (a GC pause, another process); the pooled p99 follows it.
    const blocks = ['slow', 'fast', 'fast', 'slow'];
    const after = result(blocks, { simModes: usual, stall: 3 });
    const { text, failing } = formatComparison(result(blocks, { simModes: usual }), after, { paired: true });

    expect(after.engines.firefox.frames.x4.phasesP99.nonRender).toBeCloseTo(NON_RENDER_P99 * 3, 1);
    expect(failing).toBe(0);
    for (const engine of ['chromium', 'firefox', 'webkit']) {
      for (const speed of ['×1', '×4']) expect(verdict(text, engine, `frame ${speed} p99 sim+input+camera+minimap+hud ms`)).toBe('neutral');
    }
  });
});

describe('sim floors', () => {
  // The smallest sim change each floor flags. Literal, like P99_FLOORS: README states these numbers.
  it('flag Firefox above 10% paired and 5% unpaired, and Chromium above 7% in both', () => {
    const blocks = ['fast', 'fast', 'fast', 'fast'];
    // Paired Firefox sides mix the modes (two stuck sides always ask for a rerun); a plain run lands in one.
    const simModes = (paired) => (paired ? usual : undefined);
    const judge = (sim, paired) =>
      formatComparison(result(blocks, { simModes: simModes(paired) }), result(blocks, { sim, simModes: simModes(paired) }), { paired }).text;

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

  it('takes each mode level from all its blocks, not the most extreme one', () => {
    // ±3% between blocks of one mode, and the sides' modes in different blocks. At ×1.095 the mode levels move by +10.6%
    // (fast) and +8.4% (slow): neutral. Taken from the fastest and slowest block alone, both pass 10%.
    const spread = { spread: [1.03, 0.97, 1, 1.02] };
    const { text } = judge(['fast', 'fast', 'slow', 'slow'], ['slow', 'slow', 'fast', 'fast'], 1.095, spread);
    expect(verdict(text, 'firefox', 'sim ms/tick')).toBe('neutral');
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

  // The full 17% gap and ±3% between blocks of one mode.
  const stuck = { gap: 0.17, spread: [1.03, 0.97, 1, 1.02] };
  const slowOnly = ['slow', 'slow', 'slow', 'slow'];
  const fastOnly = ['fast', 'fast', 'fast', 'fast'];
  const expectRerun = ({ text, failing }) => {
    expect(failing).toBeGreaterThan(0);
    expect(row(text, 'firefox', 'sim ms/tick')).toMatchObject({ metric: 'sim ms/tick (one mode: rerun)', verdict: 'one mode: rerun' });
  };

  it('asks for a rerun when one side stuck in one mode hides which mode it ran in', () => {
    // "before" stuck slow against the usual mix. Its one mode can't be placed, so the fast comparison is off by the gap:
    // a +20% regression reads fast +1.6%.
    for (const sim of [1, 1.05, 1.11, 1.2]) expectRerun(judge(slowOnly, usual, sim, stuck));
    // "after" stuck fast, with identical code (#190's ff-traj3): the slow comparison reads about −15%.
    expectRerun(judge(usual, fastOnly, 1, stuck));
    // A stuck side with one block 9% off its mode: still one mode, not two modes 9% apart.
    const slowOffBlock = [SIM_SLOW, SIM_SLOW, SIM_SLOW * 1.09, SIM_SLOW];
    for (const sim of [1, 1.28]) expectRerun(judge(slowOffBlock, usual, sim, { gap: 0.17 }));
    // Past the floor in both comparisons, the change is real whichever mode the stuck side ran in.
    expect(row(judge(slowOnly, usual, 1.35, stuck).text, 'firefox', 'sim ms/tick')).toMatchObject({
      metric: 'sim ms/tick (one mode)',
      verdict: '**regression**',
    });
    // Past the floor in opposite directions (a wide 30% gap, "after" stuck between the modes): no verdict either way.
    expectRerun(judge(usual, [0.237, 0.237, 0.237, 0.237], 1, { gap: 0.3 }));
  });

  it('always asks for a rerun when both sides are stuck in one mode', () => {
    // Opposite modes: an A/A reads ±15–17%, the same as a regression the size of the gap. Same mode: still unplaced.
    for (const [before, after, sim] of [
      [slowOnly, fastOnly, 1],
      [slowOnly, fastOnly, 1.2],
      [fastOnly, slowOnly, 1],
      [slowOnly, slowOnly, 1],
    ]) {
      expectRerun(judge(before, after, sim, stuck));
    }
  });

  it('splits each side into its own rounds', () => {
    // "before" in 2 rounds of 4 runs, "after" in 4 of 2. Split by "before"'s rounds, "after" would look like one mode.
    const before = result(frameBlocks, { simModes: ['slow', 'slow', 'fast', 'fast'], config: { rounds: 2 } });
    const after = result(frameBlocks, { simModes: ['slow', 'fast', 'slow', 'fast'], sim: 1.03 });
    const { text } = formatComparison(before, after, { paired: true });
    expect(row(text, 'firefox', 'sim ms/tick')).toMatchObject({ metric: expect.stringMatching(/\((fast|slow) mode\)$/), verdict: 'neutral' });
  });
});

describe('bigmap', () => {
  // Firefox's bigmap sim in #353's A/A runs: one level per side, blocks within a few percent of each other.
  const level = [0.41, 0.42, 0.405, 0.415];
  const frameBlocks = ['fast', 'fast', 'fast', 'fast'];
  const file = (scenario, sim = 1) => result(frameBlocks, { simModes: level, sim, config: { scenario } });
  const judge = (scenario, sim) => formatComparison(file(scenario), file(scenario, sim), { paired: true });

  it('judges Firefox sim on the plain medians against a 10% floor, where stress asks for a rerun', () => {
    expect(row(judge('bigmap', 1).text, 'firefox', 'sim ms/tick')).toMatchObject({ metric: 'sim ms/tick', change: '+0.0%', verdict: 'neutral' });
    expect(judge('bigmap', 1).failing).toBe(0);
    expect(verdict(judge('bigmap', 1.09).text, 'firefox', 'sim ms/tick')).toBe('neutral');
    expect(row(judge('bigmap', 1.11).text, 'firefox', 'sim ms/tick')).toMatchObject({ threshold: '±10.0%', verdict: '**regression**' });
    expect(verdict(judge('bigmap', 0.89).text, 'firefox', 'sim ms/tick')).toBe('win');
    // The same sides on stress, and in a file from before scenarios, which is a stress run.
    expect(verdict(judge('stress', 1).text, 'firefox', 'sim ms/tick')).toBe('one mode: rerun');
    expect(verdict(judge(undefined, 1).text, 'firefox', 'sim ms/tick')).toBe('one mode: rerun');
  });

  it("keeps stress's floors for every other row", () => {
    const thresholds = (scenario) =>
      rows(judge(scenario, 1).text)
        .filter((r) => !(r.engine === 'firefox' && r.metric.startsWith('sim')))
        .map((r) => [r.engine, r.metric, r.threshold]);
    expect(thresholds('bigmap')).toEqual(thresholds('stress'));
    expect(thresholds('bigmap')).toContainEqual(['firefox', 'frame ×4 p99 sim+input+camera+minimap+hud ms', '±15.0%']);
  });

  it("judges an unknown scenario like stress, even one named after an object's inherited key", () => {
    for (const scenario of ['toString', 'constructor', '__proto__']) {
      expect(verdict(judge(scenario, 1).text, 'firefox', 'sim ms/tick')).toBe('one mode: rerun');
    }
  });
});

describe('camera views', () => {
  const blocks = ['fast', 'fast', 'fast', 'fast'];
  /** A file with the default view at `result`'s defaults and each of `views` ({ name: tails }) at ×1, as run.mjs writes. */
  const withViews = (views) => {
    const file = result(blocks, { simModes: usual });
    for (const engine of Object.values(file.engines)) {
      engine.views = Object.fromEntries(
        Object.entries(views).map(([view, tails]) => [view, { frames: { x1: frames(blocks, { scale: 1, render: 1, nonRender: 1, stall: 1, ...tails }) } }]),
      );
    }
    return file;
  };

  it("judges each view's ×1 rows on their own, against the same floors", () => {
    const before = withViews({ zoomedOut: {}, panning: {} });
    const after = withViews({ zoomedOut: { scale: 1.2 }, panning: { nonRender: 1.03 } });
    const { text, failing } = formatComparison(before, after, { paired: true });

    // p50 and the judged tail, +20% each, in every engine.
    expect(failing).toBe(6);
    for (const engine of ['chromium', 'firefox', 'webkit']) {
      expect(row(text, engine, 'zoomedOut: frame ×1 p50 ms')).toMatchObject({ change: '+20.0%', verdict: '**regression**' });
      expect(verdict(text, engine, 'zoomedOut: frame ×1 p99 render ms')).toBe('not judged');
      expect(row(text, engine, 'panning: frame ×1 p99 sim+input+camera+minimap+hud ms')).toMatchObject({ change: '+3.0%', verdict: 'neutral' });
      expect(verdict(text, engine, 'panning: frame ×1 p50 ms')).toBe('neutral');
      // The default view's rows are unchanged, and views run ×1 only.
      expect(verdict(text, engine, 'frame ×1 p50 ms')).toBe('neutral');
      expect(row(text, engine, 'zoomedOut: frame ×4')).toBeUndefined();
    }
    expect(rows(text).filter((r) => r.engine === 'chromium' && r.metric.startsWith('zoomedOut: '))).toHaveLength(5);
  });

  it('skips the view rows against a file from before the views', () => {
    const { text, failing } = formatComparison(result(blocks, { simModes: usual }), withViews({ zoomedOut: { scale: 1.2 } }), { paired: true });
    expect(failing).toBe(0);
    expect(rows(text).some((r) => r.metric.includes(':'))).toBe(false);
  });
});

describe('fog rows (#461)', () => {
  const blocks = ['fast', 'fast', 'fast', 'fast'];
  /** A file whose ×1 and ×4 frames carry a fog pass of `ms` per frame, as `summarizeFrames` writes it. */
  const withFog = (ms) => {
    const file = result(blocks, { simModes: usual });
    for (const engine of Object.values(file.engines)) {
      for (const speed of ['x1', 'x4']) engine.frames[speed].fog = { msPerFrame: ms, p99: ms * 2, p99PerRun: summarize(runs(blocks, () => ms * 2)), callsPerFrame: 400, overheadMsPerCall: 0.0001 };
    }
    return file;
  };

  it('shows the fog pass without a verdict, however much it moves', () => {
    const { text, failing } = formatComparison(withFog(0.05), withFog(0.15), { paired: true });
    expect(failing).toBe(0);
    for (const engine of ['chromium', 'firefox', 'webkit']) {
      for (const speed of ['×1', '×4']) {
        expect(row(text, engine, `frame ${speed} fog mean ms`)).toMatchObject({ change: '+200.0%', verdict: 'not judged' });
        expect(verdict(text, engine, `frame ${speed} p99 fog ms`)).toBe('not judged');
      }
    }
  });

  it('skips the fog rows against a side without fog', () => {
    const { text, failing } = formatComparison(result(blocks, { simModes: usual }), withFog(0.15), { paired: true });
    expect(failing).toBe(0);
    expect(rows(text).some((r) => r.metric.includes('fog'))).toBe(false);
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

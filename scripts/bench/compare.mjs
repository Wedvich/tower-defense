#!/usr/bin/env node
/**
 * Before/after table for a fix PR, with a verdict per engine and metric (#137's rule):
 *
 *   node scripts/bench/compare.mjs bench-results/<paired>.json        # reprint a `run.mjs --base` result
 *   node scripts/bench/compare.mjs before.json after.json             # two separate runs: no frame verdicts
 *
 * For a fix PR, run `run.mjs --base main` on the branch: it measures both sides interleaved and prints this table.
 * Frame rows from two separate invocations get "unpaired" instead of a verdict: drift between invocations is larger
 * than the effects we look for (#148). Sim and alloc rows hold up across invocations and keep their verdicts.
 *
 * Verdict per metric: change = after / before - 1, threshold = the engine's noise floor for the metric kind (FLOORS,
 * the same for every scenario: #353 measured bigmap's).
 *   change > +threshold  → regression (blocks the PR unless another engine's win is big and the PR argues it)
 *   change < -threshold  → win
 *   otherwise            → neutral
 * Frame p95, whole-frame p99 and render p99 rows are shown without a verdict (see NOT_JUDGED below).
 * Each camera view other than the default (`views` in a result file, #406) gets its own ×1 frame rows, prefixed with
 * the view's name and judged against the same floors.
 * A paired Firefox sim row on `stress` compares its page-load modes separately and takes the smaller change, or reads
 * "one mode: rerun" when a side ran in one mode and only one comparison passes the floor (see modalSimChange); that
 * exits 1 too. On `bigmap` it compares plain medians (SCENARIO_MODAL_SIM).
 * Unpaired sim rows also use twice the larger of the two files' own run-to-run noise when that is above the floor, and
 * read "noisy: rerun" when that noise is above NOISY. Paired rows don't: each side's spread includes the drift between
 * blocks, which interleaving cancels.
 * Metrics missing from either file (a --sim-only run, Firefox/WebKit alloc) are skipped.
 * Lower is better for every metric here. Exits 1 if any metric is a regression, noisy or a rerun: all need action.
 */
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { markdownTable, summarize } from './stats.mjs';

/**
 * Noise floors per engine and metric kind (sim median, frame p50, frame p99 of sim + input + HUD, Chromium bytes
 * allocated): the largest change between identical interleaved runs (`run.mjs --base HEAD`) on the reference machine (a laptop with a GPU) with
 * other agents running (#148), about 1.5× with margin, and never below the earlier floors for sim and alloc.
 * Largest seen: Chromium sim 2.5%, p50 3.7%; Firefox 9.1%, 5.5%; WebKit 2.9%, 5.6% (#148, six runs).
 * p99 is sim + input + HUD per frame, with frames padded to a fixed duty cycle (#198, three runs): Chromium 4.6%,
 * Firefox 10.3%, WebKit 9.2%. Chromium uses its p50 floor, as tails are no steadier than medians. Firefox's 10.3% came
 * from a busy Mac, where two stalled runs on one side moved its median of 8 up a rank: 15%, about 1.5× that. WebKit's
 * tail lands on one of two levels per page load, up to 15.5% apart, so a side stuck on one level reads the whole gap:
 * 17%.
 * `simUnpaired` is the sim floor for two separate files, where it differs from `sim`. Firefox's sim runs in one of two
 * modes about 15% apart, set per page load (#186). A plain run loads the page once and lands in the same mode every
 * time, so separate files use 5%. Paired, its blocks are compared mode by mode (modalSimChange): over 19 A/A runs
 * (#148, #190, #191, #195) that moved by at most 4.1%, where the plain medians moved by up to 13.1% against the old 14%
 * floor. The 10% floor is more than 1.5× that: the rule is new, and it is still well under the 11–17% mode gap.
 * Re-measure if the machine, the scenario or the run counts change.
 */
export const FLOORS = {
  chromium: { sim: 0.07, p50: 0.06, p99: 0.06, alloc: 0.02 },
  firefox: { sim: 0.1, simUnpaired: 0.05, p50: 0.09, p99: 0.15, alloc: 0.02 },
  webkit: { sim: 0.06, p50: 0.09, p99: 0.17, alloc: 0.02 },
};

/**
 * Rows shown without a verdict. See the README.
 * - Frame p95 (#190). In Firefox and WebKit each run's p95 lands in one of two modes about 40% apart, depending on which
 *   side of a cluster of slow frames the run's p95 falls, which varies by page load and run. When about half the runs
 *   land in each, each side's median is a coin toss however many blocks there are: identical code read +19.5% and
 *   −19.6%.
 * - Whole-frame and render p99 (#198). Render includes WebGL calls that block on GPU back-pressure, so when the work
 *   before render gets cheaper, more frames land in the blocking class and the tail rises: PR #197 cut Firefox's sim by
 *   64% and its ×4 frame p99 read +26 to +53%. The tail is judged on sim + input + HUD per frame (kind 'p99') instead.
 * - The fog pass (#461), a part of render, net of its timer's calibrated cost inside each span: no floors were measured
 *   for it, and at a few hundredths of a ms a frame it sits near the timer's resolution in Firefox and WebKit. It is
 *   held to the big map's budget in the README, not to a change.
 */
const NOT_JUDGED = new Set(['p95', 'p99Frame', 'p99Render', 'fog']);

const percent = (change) => `${change >= 0 ? '+' : ''}${(change * 100).toFixed(1)}%`;

/** Engines whose sim runs in one of two modes per page load, so a paired sim row compares mode with mode (#195). */
const MODAL_SIM = new Set(['firefox']);

/** A result file's scenario. Files from before #331 have no scenario: they are all stress runs. */
const scenario = (result) => result.config.scenario ?? 'stress';

/**
 * MODAL_SIM per scenario where it differs from `stress`'s, which it was measured on.
 * bigmap (#353): in four A/A runs each side's Firefox sim blocks sat at one level, within 3–7% of each other on a quiet
 * machine (10% in a loaded run), so every paired row read "one mode: rerun". Its plain medians moved by at most 3.9%,
 * so they are judged against the 10% sim floor, which also covers a rare slow block (one of 32 read 13% above its side).
 */
const SCENARIO_MODAL_SIM = new Map([['bigmap', new Set()]]);

/** Blocks within this of a side's fastest (slowest) block are in its fast (slow) mode. The modes are 11–17% apart. */
const MODE_BAND = 0.08;

/**
 * A side is in one mode unless its slow level is at least this far above its fast level: under the smallest gap seen
 * (11%), and over MODE_BAND, so one block a little more than the band off a stuck side doesn't pass for a second mode.
 */
const MIN_MODE_GAP = 0.1;

/**
 * The paired sim row for an engine with page-load modes: each side's fast mode against the other's, and slow against
 * slow. In default runs most sides mix the modes, but a side can stick in one mode, slow or fast, for every block, so
 * comparing medians compared slow with fast: identical code read −13.1% (#190). A real change moves both modes, so
 * both comparisons see it; a flipped mode mix moves at most one.
 * - Both sides show both modes: judge the smaller change, or nothing if the two disagree in sign.
 * - One side shows one mode (MIN_MODE_GAP): its mode can't be placed, so one comparison may be off by the whole mode
 *   gap. Judge the smaller change only if both pass `floor` the same way; otherwise, if either passes it, ask for a
 *   rerun (a regression of up to about 28% can hide here); else nothing.
 * - Both sides show one mode: a change the size of the gap looks just like a mode swap, so always ask for a rerun.
 * `before` and `after` are { runs, rounds }, runs in block order. Returns the change to judge and the values compared,
 * the mode label, `rerun`, and `changeText` with both changes when there is no single change to show.
 */
export function modalSimChange(before, after, floor) {
  const modes = ({ runs, rounds }) => {
    const perBlock = runs.length / rounds;
    const blocks = Array.from({ length: rounds }, (_, i) => runs.slice(i * perBlock, (i + 1) * perBlock));
    const levels = blocks.map((block) => summarize(block).median);
    const fastest = Math.min(...levels);
    const slowest = Math.max(...levels);
    const level = (keep) => summarize(blocks.filter((_, i) => keep(levels[i])).flat()).median;
    const fast = level((v) => v <= fastest * (1 + MODE_BAND));
    const slow = level((v) => v >= slowest / (1 + MODE_BAND));
    return {
      fast,
      slow,
      oneMode: slow < fast * (1 + MIN_MODE_GAP),
    };
  };
  const b = modes(before);
  const a = modes(after);
  const fast = a.fast / b.fast - 1;
  const slow = a.slow / b.slow - 1;
  const agree = Math.sign(fast) === Math.sign(slow);
  const smaller = Math.abs(fast) <= Math.abs(slow)
    ? { change: fast, mode: 'fast mode', before: b.fast, after: a.fast }
    : { change: slow, mode: 'slow mode', before: b.slow, after: a.slow };
  const unjudged = (mode, rerun = false) => ({
    change: 0,
    mode,
    rerun,
    before: summarize(before.runs).median,
    after: summarize(after.runs).median,
    changeText: `fast ${percent(fast)}, slow ${percent(slow)}`,
  });
  if (b.oneMode && a.oneMode) return unjudged('one mode: rerun', true);
  if (b.oneMode || a.oneMode) {
    if (agree && Math.abs(smaller.change) > floor) return { ...smaller, mode: 'one mode' };
    if (Math.max(Math.abs(fast), Math.abs(slow)) > floor) return unjudged('one mode: rerun', true);
    return unjudged('one mode');
  }
  return agree ? smaller : unjudged('modes disagree');
}

/** A file whose own run-to-run noise is above this for a metric was taken on a busy machine: rerun it. */
const NOISY = 0.05;

/**
 * A view's frame rows at `speeds`, labels starting with `prefix`; `framesOf(engine)` is its `frames`. Per speed: p50
 * judged, p95 shown, and the p99 rows: whole frame and render shown, every phase but render judged (NOT_JUDGED).
 */
function frameMetrics(prefix, framesOf, speeds) {
  return speeds.flatMap((speed) => {
    const label = `${prefix}frame ×${speed.slice(1)}`;
    const of = (e) => framesOf(e)?.[speed];
    const perRun = (key, pooled) => (e, paired) => (paired ? of(e)?.[`${key}PerRun`]?.median : of(e)?.[pooled ?? key]);
    const phase = (name) => (e, paired) => (paired ? of(e)?.phasesP99PerRun?.[name].median : of(e)?.phasesP99?.[name]);
    return [
      [`${label} p50 ms`, 'p50', perRun('p50'), (e) => of(e)?.p50PerRun.noise ?? 0],
      [`${label} p95 ms`, 'p95', perRun('p95'), () => 0],
      [`${label} p99 ms`, 'p99Frame', perRun('p99'), () => 0],
      // `nonRender`: sim + input + HUD before #406 added the camera phase, and the minimap since #421.
      [`${label} p99 sim+input+camera+minimap+hud ms`, 'p99', phase('nonRender'), () => 0],
      [`${label} p99 render ms`, 'p99Render', phase('render'), () => 0],
      // The fog pass inside render (#461), net of the timer: shown when both sides have one, never judged, like render.
      [`${label} fog mean ms`, 'fog', (e) => of(e)?.fog?.msPerFrame, () => 0],
      [`${label} p99 fog ms`, 'fog', (e, paired) => (paired ? of(e)?.fog?.p99PerRun.median : of(e)?.fog?.p99), () => 0],
    ];
  });
}

/**
 * [label, kind, value, noise] for every compared metric: the default view's, then each other camera view's (`views`,
 * ×1 only, as `run.mjs` runs them). Interleaved (paired) frame rows use the median of the runs' own percentiles;
 * separate files only have the pooled ones.
 */
function metrics(views) {
  return [
    ['sim ms/tick', 'sim', (e) => e.sim?.msPerTick.median, (e) => e.sim?.msPerTick.noise ?? 0],
    ...frameMetrics('', (e) => e.frames, ['x1', 'x4']),
    ...views.flatMap((view) => frameMetrics(`${view}: `, (e) => e.views?.[view]?.frames, ['x1'])),
    ['alloc KB/tick (sim)', 'alloc', (e) => e.chromium?.sim.alloc.bytesPerUnit / 1024, () => 0],
    ['alloc KB/frame (×4)', 'alloc', (e) => e.chromium?.framesX4.alloc.bytesPerUnit / 1024, () => 0],
  ];
}

/** Metric kinds that only mean something when both sides ran interleaved in one invocation (`run.mjs --base`). */
const PAIRED_ONLY = new Set(['p50', 'p99']);

/** `run.mjs`'s default timed runs per side (paired: per `--base` invocation, split over `rounds` blocks). */
export const DEFAULT_RUNS = { single: 9, paired: 8 };
export const DEFAULT_ROUNDS = 4;

/**
 * A warning when a result has fewer timed runs per block, or a paired one fewer rounds, than `run.mjs` takes by default
 * (`--quick`, a low `--runs` or `--rounds`):
 * the floors were measured at the defaults, so its verdicts don't count for a PR. Undefined at or above the defaults.
 */
export function fewRunsWarning(config, { paired }) {
  const perBlock = config.runs / config.rounds;
  const defaultPerBlock = paired ? DEFAULT_RUNS.paired / DEFAULT_ROUNDS : DEFAULT_RUNS.single;
  // Fewer rounds give the modal sim comparison fewer blocks to find each side's modes in.
  const fewRounds = paired && config.rounds < DEFAULT_ROUNDS;
  if (perBlock >= defaultPerBlock && !fewRounds) return undefined;
  const runs = paired ? `${config.runs} runs in ${config.rounds} rounds, ${perBlock} per block` : `${config.runs} runs`;
  const defaults = paired ? `default ${DEFAULT_ROUNDS} rounds, ${defaultPerBlock} per block` : `default ${defaultPerBlock}`;
  return `warning: ${runs} (${defaults}): a smoke check, not for PR verdicts`;
}

/**
 * The before/after table and how many metrics need action. `paired` is true for the two sides of one `run.mjs --base`
 * invocation; for separate files, frame rows are shown without a verdict, because drift between invocations is larger
 * than the effects we look for (#148).
 */
export function formatComparison(before, after, { paired }) {
  const rows = [];
  // A scenario mismatch is warned about below; the after side's scenario decides.
  const modalSim = SCENARIO_MODAL_SIM.get(scenario(after)) ?? MODAL_SIM;
  let failing = 0;
  let unpaired = 0;
  for (const engine of Object.keys(after.engines)) {
    const b = before.engines[engine];
    const a = after.engines[engine];
    if (!b) continue;
    // A view missing from "before" (a file from before #406) has no values there, so its rows are skipped below.
    for (const [label, kind, value, noise] of metrics(Object.keys(a.views ?? {}))) {
      let vb = value(b, paired);
      let va = value(a, paired);
      if (!Number.isFinite(vb) || !Number.isFinite(va)) continue;
      let change = va / vb - 1;
      let rowLabel = label;
      let changeText = percent(change);
      if (kind === 'sim' && paired && modalSim.has(engine)) {
        const modal = modalSimChange(
          { runs: b.sim.msPerTick.runs, rounds: before.config.rounds },
          { runs: a.sim.msPerTick.runs, rounds: after.config.rounds },
          FLOORS[engine].sim,
        );
        ({ change, before: vb, after: va } = modal);
        rowLabel = `${String(label)} (${modal.mode})`;
        changeText = modal.changeText ?? percent(change);
        if (modal.rerun) {
          failing++;
          rows.push([engine, rowLabel, vb.toFixed(3), va.toFixed(3), changeText, `±${(FLOORS[engine].sim * 100).toFixed(1)}%`, 'one mode: rerun']);
          continue;
        }
      }
      if (NOT_JUDGED.has(kind)) {
        rows.push([engine, rowLabel, vb.toFixed(3), va.toFixed(3), changeText, '–', 'not judged']);
        continue;
      }
      if (!paired && PAIRED_ONLY.has(kind)) {
        unpaired++;
        rows.push([engine, rowLabel, vb.toFixed(3), va.toFixed(3), changeText, '–', 'unpaired']);
        continue;
      }
      // Interleaving cancels drift between blocks, which each side's run-to-run noise includes, so a paired comparison
      // is judged by the floors alone (they were measured from paired runs under normal load).
      const ownNoise = paired ? 0 : Math.max(noise(b), noise(a));
      const floors = FLOORS[engine];
      const floor = (kind === 'sim' && !paired ? floors?.simUnpaired : undefined) ?? floors?.[kind] ?? 0.1;
      const threshold = Math.max(floor, 2 * ownNoise);
      const noisy = ownNoise > NOISY;
      const verdict = noisy ? 'noisy: rerun' : change > threshold ? '**regression**' : change < -threshold ? 'win' : 'neutral';
      if (noisy || change > threshold) failing++;
      rows.push([engine, rowLabel, vb.toFixed(3), va.toFixed(3), changeText, `±${(threshold * 100).toFixed(1)}%`, verdict]);
    }
  }

  const warnings = [];
  if (scenario(before) !== scenario(after)) warnings.push(`scenario differs: ${scenario(before)} → ${scenario(after)}; the rows compare different scenes`);
  for (const key of ['runs', 'rounds', 'warmup', 'ticks', 'frames']) {
    if (before.config[key] !== after.config[key]) warnings.push(`config.${key} differs: ${before.config[key]} → ${after.config[key]}`);
  }
  if (before.git.dirty) warnings.push('before was taken with uncommitted changes in src/');
  if (unpaired > 0) warnings.push('separate invocations: frame rows get no verdict; use `run.mjs --base <ref>` for those');

  const header = `before ${before.git.sha}${before.git.dirty ? ' (dirty)' : ''}, after ${after.git.sha}${after.git.dirty ? ' (dirty)' : ''}${paired ? ', interleaved' : ''}`;
  const table = markdownTable(['engine', 'metric', 'before', 'after', 'change', 'threshold', 'verdict'], rows);
  const notes = warnings.map((warning) => `warning: ${warning}\n`).join('');
  return { text: `${notes}${notes ? '\n' : ''}${header}\n\n${table}`, failing };
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const paths = process.argv.slice(2);
  if (paths.length < 1 || paths.length > 2) {
    console.error('usage: node scripts/bench/compare.mjs <paired.json> | <before.json> <after.json>');
    process.exit(2);
  }
  const files = paths.map((path) => JSON.parse(readFileSync(path, 'utf8')));
  if (files.length === 1 && !files[0].paired) {
    console.error(`${paths[0]} is a single run, not the output of run.mjs --base: pass a before and an after file`);
    process.exit(2);
  }
  const [before, after] = files.length === 1 ? [files[0].before, files[0].after] : files;
  const paired = files.length === 1;
  const { text, failing } = formatComparison(before, after, { paired });
  console.log(text);
  const few = [...new Set([before, after].map((file) => fewRunsWarning(file.config, { paired })).filter((w) => w !== undefined))];
  if (few.length > 0) console.log(`\n${few.join('\n')}`);
  if (failing > 0) process.exitCode = 1;
}

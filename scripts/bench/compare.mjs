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
 * Verdict per metric: change = after / before - 1, threshold = the engine's noise floor for the metric kind (FLOORS).
 *   change > +threshold  → regression (blocks the PR unless another engine's win is big and the PR argues it)
 *   change < -threshold  → win
 *   otherwise            → neutral
 * Frame p95 rows are shown without a verdict (see P95 below).
 * Unpaired sim rows also use twice the larger of the two files' own run-to-run noise when that is above the floor, and
 * read "noisy: rerun" when that noise is above NOISY. Paired rows don't: each side's spread includes the drift between
 * blocks, which interleaving cancels.
 * Metrics missing from either file (a --sim-only run, Firefox/WebKit alloc) are skipped.
 * Lower is better for every metric here. Exits 1 if any metric is a regression or noisy: both need action.
 */
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { markdownTable } from './stats.mjs';

/**
 * Noise floors per engine and metric kind (sim median, frame p50, frame p99, Chromium bytes allocated): the largest
 * change between identical interleaved runs (`run.mjs --base HEAD`) on the reference machine (a laptop with a GPU) with other agents running
 * (#148), about 1.5× with margin, and never below the earlier floors for sim and alloc.
 * Largest seen: Chromium sim 2.5%, p50 3.7%; Firefox 9.1%, 5.5%; WebKit 2.9%, 5.6% (#148, six runs). p99 over seven
 * runs (#148, #190, #191): Chromium 3.8%, Firefox 11.2%, WebKit 4.1%.
 * `simUnpaired` is the sim floor for two separate files, where it differs from `sim`. Firefox needs its own: its sim
 * runs in one of two modes about 15% apart, set per page load and often sticking to one bundle across loads (#186),
 * and an interleaved run loads each side four times, so the modes can split by side. A plain run loads the page once,
 * right after launch, and lands in the same mode every time.
 * Re-measure if the machine, the scenario or the run counts change.
 */
export const FLOORS = {
  chromium: { sim: 0.07, p50: 0.06, p99: 0.06, alloc: 0.02 },
  firefox: { sim: 0.14, simUnpaired: 0.05, p50: 0.09, p99: 0.17, alloc: 0.02 },
  webkit: { sim: 0.06, p50: 0.09, p99: 0.08, alloc: 0.02 },
};

/**
 * Frame p95 rows get no verdict (#190). In Firefox and WebKit each run's p95 lands in one of two modes about 40% apart,
 * depending on which side of a cluster of slow frames the run's p95 falls, which varies by page load and run. When about
 * half the runs land in each, each side's median is a coin toss however many blocks there are: identical code read
 * +19.5% and −19.6%. p99 sits inside the cluster, so it doesn't depend on the mode and moves when frames get slower.
 * Chromium's p95 is stable, but its p99 flags the same slowdowns, so one rule covers every engine. See the README.
 */
const P95 = 'p95';

/** A file whose own run-to-run noise is above this for a metric was taken on a busy machine: rerun it. */
const NOISY = 0.05;

/**
 * [label, kind, value, noise] for every compared metric. Interleaved (paired) frame rows use the median of the runs'
 * own percentiles; separate files only have the pooled ones.
 */
const METRICS = [
  ['sim ms/tick', 'sim', (e) => e.sim?.msPerTick.median, (e) => e.sim?.msPerTick.noise ?? 0],
  ['frame ×1 p50 ms', 'p50', (e, paired) => (paired ? e.frames?.x1.p50PerRun.median : e.frames?.x1.p50), (e) => e.frames?.x1.p50PerRun.noise ?? 0],
  ['frame ×1 p95 ms', P95, (e, paired) => (paired ? e.frames?.x1.p95PerRun?.median : e.frames?.x1.p95), () => 0],
  ['frame ×1 p99 ms', 'p99', (e, paired) => (paired ? e.frames?.x1.p99PerRun?.median : e.frames?.x1.p99), () => 0],
  ['frame ×4 p50 ms', 'p50', (e, paired) => (paired ? e.frames?.x4.p50PerRun.median : e.frames?.x4.p50), (e) => e.frames?.x4.p50PerRun.noise ?? 0],
  ['frame ×4 p95 ms', P95, (e, paired) => (paired ? e.frames?.x4.p95PerRun?.median : e.frames?.x4.p95), () => 0],
  ['frame ×4 p99 ms', 'p99', (e, paired) => (paired ? e.frames?.x4.p99PerRun?.median : e.frames?.x4.p99), () => 0],
  ['alloc KB/tick (sim)', 'alloc', (e) => e.chromium?.sim.alloc.bytesPerUnit / 1024, () => 0],
  ['alloc KB/frame (×4)', 'alloc', (e) => e.chromium?.framesX4.alloc.bytesPerUnit / 1024, () => 0],
];

/** Metric kinds that only mean something when both sides ran interleaved in one invocation (`run.mjs --base`). */
const PAIRED_ONLY = new Set(['p50', 'p99']);

/** `run.mjs`'s default timed runs per side (paired: per `--base` invocation, split over `rounds` blocks). */
export const DEFAULT_RUNS = { single: 9, paired: 8 };
export const DEFAULT_ROUNDS = 4;

/**
 * A warning when a result has fewer timed runs per block than `run.mjs` takes by default (`--quick` or a low `--runs`):
 * the floors were measured at the defaults, so its verdicts don't count for a PR. Undefined at or above the defaults.
 */
export function fewRunsWarning(config, { paired }) {
  const perBlock = config.runs / config.rounds;
  const defaultPerBlock = paired ? DEFAULT_RUNS.paired / DEFAULT_ROUNDS : DEFAULT_RUNS.single;
  if (perBlock >= defaultPerBlock) return undefined;
  const runs = paired ? `${config.runs} runs, ${perBlock} per block` : `${config.runs} runs`;
  return `warning: ${runs} (default ${defaultPerBlock}${paired ? ' per block' : ''}): a smoke check, not for PR verdicts`;
}

/**
 * The before/after table and how many metrics need action. `paired` is true for the two sides of one `run.mjs --base`
 * invocation; for separate files, frame rows are shown without a verdict, because drift between invocations is larger
 * than the effects we look for (#148).
 */
export function formatComparison(before, after, { paired }) {
  const rows = [];
  let failing = 0;
  let unpaired = 0;
  for (const engine of Object.keys(after.engines)) {
    const b = before.engines[engine];
    const a = after.engines[engine];
    if (!b) continue;
    for (const [label, kind, value, noise] of METRICS) {
      const vb = value(b, paired);
      const va = value(a, paired);
      if (!Number.isFinite(vb) || !Number.isFinite(va)) continue;
      const change = va / vb - 1;
      const changeText = `${change >= 0 ? '+' : ''}${(change * 100).toFixed(1)}%`;
      if (kind === P95) {
        rows.push([engine, label, vb.toFixed(3), va.toFixed(3), changeText, '–', 'not judged']);
        continue;
      }
      if (!paired && PAIRED_ONLY.has(kind)) {
        unpaired++;
        rows.push([engine, label, vb.toFixed(3), va.toFixed(3), changeText, '–', 'unpaired']);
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
      rows.push([engine, label, vb.toFixed(3), va.toFixed(3), changeText, `±${(threshold * 100).toFixed(1)}%`, verdict]);
    }
  }

  const warnings = [];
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

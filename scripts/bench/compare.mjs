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
 * Noise floors per engine and metric kind (sim median, frame p50, frame p95/p99, Chromium bytes allocated): the largest
 * change between six identical interleaved runs (`run.mjs --base HEAD`) on the reference machine (a laptop with a GPU) with other agents running
 * (#148), about 1.5× with margin, and never below the earlier floors for sim and alloc.
 * Largest seen: Chromium sim 2.5%, p50 3.7%, tail 1.5%; Firefox 9.1%, 5.5%, 11.2%; WebKit 2.9%, 5.6%, 4.0%.
 * `simUnpaired` is the sim floor for two separate files. Firefox needs its own: its sim runs in one of two modes about
 * 15% apart, set per page load and often sticking to one bundle across loads (#186), and an interleaved run loads each
 * side four times, so the modes can split by side. A plain run loads the page once, right after launch, and lands in
 * the same mode every time.
 * Re-measure if the machine, the scenario or the run counts change.
 */
export const FLOORS = {
  chromium: { sim: 0.07, simUnpaired: 0.07, p50: 0.06, tail: 0.06, alloc: 0.02 },
  firefox: { sim: 0.14, simUnpaired: 0.05, p50: 0.09, tail: 0.17, alloc: 0.02 },
  webkit: { sim: 0.06, simUnpaired: 0.06, p50: 0.09, tail: 0.08, alloc: 0.02 },
};

/** A file whose own run-to-run noise is above this for a metric was taken on a busy machine: rerun it. */
const NOISY = 0.05;

/**
 * [label, kind, value, noise] for every compared metric. Interleaved (paired) frame rows use the median of the runs'
 * own percentiles; separate files only have the pooled ones.
 */
const METRICS = [
  ['sim ms/tick', 'sim', (e) => e.sim?.msPerTick.median, (e) => e.sim?.msPerTick.noise ?? 0],
  ['frame ×1 p50 ms', 'p50', (e, paired) => (paired ? e.frames?.x1.p50PerRun.median : e.frames?.x1.p50), (e) => e.frames?.x1.p50PerRun.noise ?? 0],
  ['frame ×1 p95 ms', 'tail', (e, paired) => (paired ? e.frames?.x1.p95PerRun?.median : e.frames?.x1.p95), () => 0],
  ['frame ×1 p99 ms', 'tail', (e, paired) => (paired ? e.frames?.x1.p99PerRun?.median : e.frames?.x1.p99), () => 0],
  ['frame ×4 p50 ms', 'p50', (e, paired) => (paired ? e.frames?.x4.p50PerRun.median : e.frames?.x4.p50), (e) => e.frames?.x4.p50PerRun.noise ?? 0],
  ['frame ×4 p95 ms', 'tail', (e, paired) => (paired ? e.frames?.x4.p95PerRun?.median : e.frames?.x4.p95), () => 0],
  ['frame ×4 p99 ms', 'tail', (e, paired) => (paired ? e.frames?.x4.p99PerRun?.median : e.frames?.x4.p99), () => 0],
  ['alloc KB/tick (sim)', 'alloc', (e) => e.chromium?.sim.alloc.bytesPerUnit / 1024, () => 0],
  ['alloc KB/frame (×4)', 'alloc', (e) => e.chromium?.framesX4.alloc.bytesPerUnit / 1024, () => 0],
];

/** Metric kinds that only mean something when both sides ran interleaved in one invocation (`run.mjs --base`). */
const PAIRED_ONLY = new Set(['p50', 'tail']);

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
      if (!paired && PAIRED_ONLY.has(kind)) {
        unpaired++;
        rows.push([engine, label, vb.toFixed(3), va.toFixed(3), changeText, '–', 'unpaired']);
        continue;
      }
      // Interleaving cancels drift between blocks, which each side's run-to-run noise includes, so a paired comparison
      // is judged by the floors alone (they were measured from paired runs under normal load).
      const ownNoise = paired ? 0 : Math.max(noise(b), noise(a));
      const floorKind = kind === 'sim' && !paired ? 'simUnpaired' : kind;
      const threshold = Math.max(FLOORS[engine]?.[floorKind] ?? 0.1, 2 * ownNoise);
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
  const { text, failing } = formatComparison(before, after, { paired: files.length === 1 });
  console.log(text);
  if (failing > 0) process.exitCode = 1;
}

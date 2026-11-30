#!/usr/bin/env node
/**
 * Before/after table for a fix PR, with a verdict per engine and metric (#137's rule):
 *
 *   node scripts/bench/compare.mjs bench-results/before.json bench-results/after.json
 *
 * Run the bench on the base (main) and on the branch back to back, on the same machine, then paste the output.
 *
 * Verdict per metric: change = after / before - 1, threshold = the larger of the engine's noise floor (FLOORS, the
 * drift measured between identical runs, #138) and twice the larger of the two files' own run-to-run noise.
 *   change > +threshold  → regression (blocks the PR unless another engine's win is big and the PR argues it)
 *   change < -threshold  → win
 *   otherwise            → neutral
 * A metric whose own run-to-run noise in either file is above NOISY gets "noisy: rerun" instead of a verdict.
 * Only sim and frame p50 have run-to-run noise; frame p95/p99 are pooled over all runs and alloc is one profiled run,
 * so those are judged by the floor alone and never read "noisy".
 * Metrics missing from either file (a --sim-only run, Firefox/WebKit alloc) are skipped.
 * Lower is better for every metric here. Exits 1 if any metric is a regression or noisy: both need action.
 */
import { readFileSync } from 'node:fs';
import { markdownTable } from './stats.mjs';

/**
 * Largest drift between three identical bench invocations on main (d2abb15, Apple M4 Pro, #138), rounded up, per engine
 * and metric kind: sim median, frame p50, frame p95/p99, Chromium bytes allocated. Re-measure if the machine changes.
 */
export const FLOORS = {
  chromium: { sim: 0.07, p50: 0.05, tail: 0.1, alloc: 0.02 },
  firefox: { sim: 0.05, p50: 0.1, tail: 0.15, alloc: 0.02 },
  webkit: { sim: 0.06, p50: 0.08, tail: 0.15, alloc: 0.02 },
};

/** A file whose own run-to-run noise is above this for a metric was taken on a busy machine: rerun it. */
const NOISY = 0.05;

const [beforePath, afterPath] = process.argv.slice(2);
if (!beforePath || !afterPath) {
  console.error('usage: node scripts/bench/compare.mjs <before.json> <after.json>');
  process.exit(2);
}
const before = JSON.parse(readFileSync(beforePath, 'utf8'));
const after = JSON.parse(readFileSync(afterPath, 'utf8'));

/** [label, kind, value, noise] for every compared metric. */
const METRICS = [
  ['sim ms/tick', 'sim', (e) => e.sim?.msPerTick.median, (e) => e.sim?.msPerTick.noise ?? 0],
  ['frame ×1 p50 ms', 'p50', (e) => e.frames?.x1.p50, (e) => e.frames?.x1.p50PerRun.noise ?? 0],
  ['frame ×1 p95 ms', 'tail', (e) => e.frames?.x1.p95, () => 0],
  ['frame ×1 p99 ms', 'tail', (e) => e.frames?.x1.p99, () => 0],
  ['frame ×4 p50 ms', 'p50', (e) => e.frames?.x4.p50, (e) => e.frames?.x4.p50PerRun.noise ?? 0],
  ['frame ×4 p95 ms', 'tail', (e) => e.frames?.x4.p95, () => 0],
  ['frame ×4 p99 ms', 'tail', (e) => e.frames?.x4.p99, () => 0],
  ['alloc KB/tick (sim)', 'alloc', (e) => e.chromium?.sim.alloc.bytesPerUnit / 1024, () => 0],
  ['alloc KB/frame (×4)', 'alloc', (e) => e.chromium?.framesX4.alloc.bytesPerUnit / 1024, () => 0],
];

const rows = [];
let failing = 0;
for (const engine of Object.keys(after.engines)) {
  const b = before.engines[engine];
  const a = after.engines[engine];
  if (!b) continue;
  for (const [label, kind, value, noise] of METRICS) {
    const vb = value(b);
    const va = value(a);
    if (!Number.isFinite(vb) || !Number.isFinite(va)) continue;
    const change = va / vb - 1;
    const threshold = Math.max(FLOORS[engine]?.[kind] ?? 0.1, 2 * Math.max(noise(b), noise(a)));
    const noisy = Math.max(noise(b), noise(a)) > NOISY;
    const verdict = noisy ? 'noisy: rerun' : change > threshold ? '**regression**' : change < -threshold ? 'win' : 'neutral';
    if (noisy || change > threshold) failing++;
    rows.push([engine, label, vb.toFixed(3), va.toFixed(3), `${change >= 0 ? '+' : ''}${(change * 100).toFixed(1)}%`, `±${(threshold * 100).toFixed(1)}%`, verdict]);
  }
}

const warnings = [];
for (const key of ['runs', 'warmup', 'ticks', 'frames']) {
  if (before.config[key] !== after.config[key]) warnings.push(`config.${key} differs: ${before.config[key]} → ${after.config[key]}`);
}
if (before.git.dirty) warnings.push('before was taken with uncommitted changes in src/');
for (const warning of warnings) console.warn(`warning: ${warning}`);
if (warnings.length > 0) console.warn('');

console.log(`before ${before.git.sha}${before.git.dirty ? ' (dirty)' : ''}, after ${after.git.sha}${after.git.dirty ? ' (dirty)' : ''}\n`);
console.log(markdownTable(['engine', 'metric', 'before', 'after', 'change', 'threshold', 'verdict'], rows));
if (failing > 0) process.exitCode = 1;

# Cross-engine perf bench

```sh
pnpm exec playwright install chromium firefox webkit   # once
node scripts/bench/run.mjs                              # ~10 min: all engines, writes bench-results/<time>-<sha>.json
node scripts/bench/compare.mjs before.json after.json   # before/after table with verdicts, for fix PRs
```

Not in CI: shared runners are too noisy for timing. Run on an idle machine, on power, with nothing heavy running.
`--quick` is a smoke check, not PR numbers. Options are listed at the top of `run.mjs`.

## What runs

`run.mjs` builds `page/` with Vite (unminified, with source maps, so profiles name source functions), serves it
cross-origin isolated (so every engine gets its finest `performance.now()`), and drives `window.__bench` in headless
Chromium (V8), Firefox (SpiderMonkey) and WebKit (JSC). Headless Chromium is started with GPU flags; without them it
falls back to SwiftShader and frame times mean nothing. The run warns if any engine reports software WebGL.

**Stress scenario** (`page/stress.js`, seed 1): `setupGame`, 29 more built towers (30 in all), 200 enemies spread along
the path with 30 health. Every enemy killed or leaked is replaced at the path start, so ~200 stay live and all 30
towers fire continuously. Each run builds a fresh world and primes it for 600 ticks before timing, so every run times
the same ticks. It imports sim internals the way `tests/sim/` does and changes nothing in `src/`.

| Metric | How |
|---|---|
| sim | `ticks` stress steps (step + top-up) in the page; median and noise over the runs. A second pass times each system separately (shares only: timer overhead inflates its total). |
| frame | Frames as `src/main.ts` runs them (driver, input, renderer, HUD), one per `requestAnimationFrame`, each fed exactly 1/60 s so ×1 runs 1 step and ×4 runs 4. CPU time per frame; the GPU only shows when WebGL calls block. p50/p95/p99 pooled over all runs; noise is the spread of each run's p50. |
| scene sync | `WorldView.update` into a detached scene: our render code without Three.js's draw submission. |
| draw calls | WebGL calls per frame, counted by wrapping the context (untimed pass). |
| alloc, GC | Chromium only, via CDP: sampled heap profile including collected objects (bytes allocated per tick or frame, top sites) and V8 GC trace events. CPU profile top functions too. Firefox and WebKit expose neither to Playwright. |

Playwright's Firefox is a patched build and its WebKit is close to, not the same as, Safari's JSC. Fine for relative
before/after comparisons on one machine; don't compare absolute numbers across machines or browser versions.

## Judging a fix (#137)

Run the bench on `main` and on the branch, back to back, and paste `compare.mjs`'s table into the PR. For each engine
and metric, `change = after / before − 1`, and the threshold is the larger of that engine's noise floor (`FLOORS` in
`compare.mjs`, measured from identical runs on main) and twice the larger run-to-run noise of the two files.

- **Regression:** worse by more than the threshold in any engine. A fix may not regress any engine.
- **Neutral:** within the threshold.
- **Win:** better by more than the threshold. A big win in one engine is worth taking when the others are neutral.
- **Noisy: rerun:** a file's own run-to-run noise for that metric is above 5%. Rerun on a quieter machine. WebKit
  frame times are the noisiest metric, so expect to rerun there now and then; it isn't a failure of the fix.

Only sim and frame p50 have run-to-run noise. Frame p95/p99 are pooled over all runs and alloc comes from one profiled
run, so those are judged by the floor alone and never read "noisy" (a +14% p99 under a 15% floor is neutral).

`compare.mjs` exits 1 on any regression or noisy metric, since both need action before the table goes in a PR. It
warns when the two files used different `runs`, `warmup`, `ticks` or `frames`, or when "before" had uncommitted
changes in `src/`. Metrics missing from either file are skipped, so a `--sim-only` run compares against a full one on
the sim rows alone.

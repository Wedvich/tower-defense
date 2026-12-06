# Cross-engine perf bench

```sh
pnpm exec playwright install chromium firefox webkit   # once
node scripts/bench/run.mjs                              # ~6 min: all engines, writes bench-results/<time>-<sha>-stress.json
node scripts/bench/run.mjs --base main                  # fix PRs: main against this checkout, interleaved, with verdicts
node scripts/bench/run.mjs --base main --scenarios stress,bigmap   # big-map steps (#262 §9): both scenes, one file each
node scripts/bench/compare.mjs paired.json              # reprint a --base result's table
```

Not in CI: shared runners are too noisy for timing. Run on an idle machine, on power, with nothing heavy running.
`--quick` is a smoke check, not PR numbers, and says so under its table. Options are listed at the top of `run.mjs`.

## What runs

`run.mjs` builds `page/` with Vite (unminified, with source maps, so profiles name source functions), serves it
cross-origin isolated (so every engine gets its finest `performance.now()`), and drives `window.__bench` in headless
Chromium (V8), Firefox (SpiderMonkey) and WebKit (JSC). Headless Chromium is started with GPU flags; without them it
falls back to SwiftShader and frame times mean nothing. The run warns if any engine reports software WebGL.

**The page is TypeScript, type-checked by `pnpm check`** (#414). `tsconfig.app.json` includes `page/`, so it is
checked against `src/`'s types with `src/`'s strictness: when `src/main.ts` changes how it wires a frame (a field
`Overlay` requires, an option `createInput` requires), the page fails `pnpm typecheck` until it follows. Before
#414 two such drifts went unnoticed until a run threw (#405) or a review read the page (#407). The page's tests
(`page/*.test.mjs`) stay JavaScript like the other scripts' tests, and import the `.ts` modules; `stats.mjs` imports
`page/draws.ts` in Node, which strips its types (Node 22.18 or later).

`--scenarios` picks the scenes, in order (default `stress`). Each scenario runs through every engine before the next
starts, and writes its own result file (`…-<scenario>.json`, recorded as `config.scenario`), table and, with `--base`,
verdicts. `compare.mjs` warns when two files are different scenarios. Each scenario module (`page/stress.ts`,
`page/bigmap.ts`) exports one object with the same shape (`page/scene.ts`), and `page/bench.ts` lists them in
`SCENARIOS`.

**Stress scenario** (`page/stress.ts`, seed 1): `setupGame`, 29 more built towers (30 in all), 200 enemies spread along
the path with 15 health. Every enemy killed or leaked is replaced at the path start, so ~200 stay live and all 30
towers fire continuously. The extra towers stand along the live lane (the west lane, to the crater since #448),
in the two rings of tiles around it, picked evenly along it from the buildable ones, so the layout follows the map.
Fog (#455) refuses the locked regions, so they stand on the start region's stretch of the lane.
At 15 health both paths run all the time: over the timed ticks about half the enemies that leave the field are
killed and half leak (102 and 94; 160 and 108 before fog, on the old U about two thirds and one third). (On the U, at 30 health nearly all of
them leaked, so `Death`, the
`enemyKilled` event and death effects barely ran.) Each run builds a fresh world and primes it for 600 ticks before timing, so every run times
the same ticks. It imports sim internals the way `tests/sim/` does and changes nothing in `src/`.

Enemies are grunts built with the sim's `addEnemyComponents`, so they carry every component `Spawn` gives one; a
hand-built enemy without `LeakCost` silently stopped leaking after #182 (#218). As a guard, every timed sim run throws
(and the bench fails) unless kills and leaks are each at least 10% of the enemies that left the field in it; the sim
result's `kills` and `leaks` count the timed ticks only. `page/stress.test.mjs` runs the same check in CI. The guard
needs at least ~60 timed ticks (`--quick` has 300): fewer, and too few enemies have left yet for both shares to show.

**Bigmap scenario** (`page/bigmap.ts`, seed 1, #331): the big map's "before" for every step under #249 (design #262
§9). `setupGame` on `FIRST_MAP` (3×3 regions of 20×20 tiles), 59 more built towers (60 in all) and 400 grunts with 15
health, walking at 2 tiles per second: 2× stress. Every region is unlocked, since a new game fogs all but the start
(#455), and every lane is live (#454): the spawner starts at the wave the last lane opens in (#450). Enemies go
round-robin over the four lanes. The extra towers split evenly over the lanes, 15 a lane with setup's, each lane's
placed along it as in stress (`towerTilesAlong` in `page/scene.ts`), so every lane both kills and leaks and all
towers fire. Top-up keeps ~400 live as in stress. At 15 health and 2 tiles per second the timed ticks see 311 kills
and 258 leaks, each lane at least 63 and 44 (318 and 293 on the west lane alone, about 350 and 120 on the old U).
Health goes in whole hits: on the U 18 already halved the kills and 30 left almost none, and with every lane live 16
gives 125 kills; at a grunt's 1.5 tiles per second the south lane leaks 7, so the grunts walk faster instead. It has
the same kill/leak guard, and `page/bigmap.test.mjs` runs it in CI, with each lane's kills and leaks. Like stress, it
imports sim internals the way `tests/sim/` does and changes nothing in `src/`.

| Metric | How |
|---|---|
| sim | `ticks` scenario steps (step + top-up) in the page; median and noise over the runs. A second pass times each system separately (shares only: timer overhead inflates its total). |
| frame | Frames as `src/main.ts` runs them (driver, input, camera controller, renderer, minimap, HUD and selection panel), one per `requestAnimationFrame`, each fed exactly 1/60 s so ×1 runs 1 step and ×4 runs 4; the camera's `update` gets the same 1/60 s. CPU time per frame; the GPU only shows when WebGL calls block. p50/p95/p99 pooled over all runs; noise is the spread of each run's p50. Each frame is also split into phases (sim, input, camera, render, minimap, HUD), with a mean and a p99 per phase and for every phase but render (sim + input + camera + minimap + HUD). ×1 and ×4 in the default view, then ×1 in each other camera view (below). |
| scene sync | `WorldView.update` into a detached scene: our render code without Three.js's draw submission. |
| draw calls | WebGL calls per frame, counted by wrapping the context (untimed pass, in every camera view). Shadow pass included. The draw-call row adds up all four draw methods, instanced ones included (#372: without them `bigmap` read 676 for 682). The same pass counts draws per owner (`ownersPerFrame` in the result file): each drawn object's top-level scene object by name (`ownerOf` in `page/draws.ts`), from `Material.onBeforeRender` (main pass) and `Object3D.onBeforeShadow` (shadow pass). Its total matches the GL count. The terrain row adds up the `terrain` owner (#358's chunks; `ground` and `path` on an older `--base`); deposits are entities, so they aren't in it. |
| triangles | Triangles per frame, in the same pass: each draw call's count as Three.js counts `renderer.info.render.triangles` (`count / 3` times instances for `TRIANGLES` draws; like Three.js, other modes count none). The renderer's `WebGLRenderer` is private to `src/render/`, so the bench counts at the context. Shadow pass included, as in `renderer.info`. |
| alloc, GC | Chromium only, via CDP: sampled heap profile including collected objects (bytes allocated per tick or frame, top sites) and V8 GC trace events. CPU profile top functions too. Firefox and WebKit expose neither to Playwright. |

**Camera views** (`VIEWS` in `page/bench.ts`, #406). The page mounts the camera controller as `src/main.ts` does and
sets each view through it, so `frames` and `drawStats` take a `view`:

- `default`: the camera's home, the view a new game starts at.
- `zoomedOut`: `ZOOM_MIN`, centred on the map: the §9 budget's zoomed-out rows.
- `panning`: default zoom, from the map's centre with the right arrow key held, as a player's key pan. The camera's
  45° yaw makes that a diagonal on the ground (+x, −y), toward the `(width, 0)` corner, sliding along an edge once one
  axis is clamped. When x reaches the edge it holds left instead, back across to `(0, height)`, and so on. The
  controller's `update` moves the view every frame, so its camera phase is the controller's cost while panning, and
  render draws a scene whose culling changes every frame. Part of the pass is near the corners, with less map in
  view, so its draw counts aren't one fixed scene.

`run.mjs` runs `frames` ×1 and `drawStats` once per view besides the default: ×4 adds only sim steps, which no view
changes. Result files keep the default view in `frames` and `draws` as before, and the others under
`views.<name>.frames.x1` and `views.<name>.draws`. The table prints each view's rows prefixed with its name, and
`compare.mjs` judges each view's ×1 rows like the default's, against the same floors (see "Judging a fix").

**Page errors fail the run** (#405). An uncaught error in the page, such as an input listener that throws, means it
isn't running frames as the game does. `run.mjs` logs each one and stops with exit 1 after the page loads or after the
block in which it happened, rather than reporting numbers from a broken page.

Playwright's Firefox is a patched build and its WebKit is close to, not the same as, Safari's JSC. Fine for relative
before/after comparisons on one machine; don't compare absolute numbers across machines or browser versions.

## The big map's budget (#262 §9)

Each big-map step (map data, camera, terrain, minimap, lanes, fog and regions) runs
`run.mjs --base <merge base> --scenarios stress,bigmap` on the GPU machine and holds `bigmap` to this budget. The
baseline is #454's run, with every lane live (#331's before the lanes went to the crater). "Today" is `stress` on `main` at `8379d1c`, from the design.

| Metric (`bigmap`, Chromium) | Today (`stress`) | Budget |
|---|---|---|
| sim ms/tick | 0.083 | ≤ 0.35 |
| sim + input + camera + minimap + HUD p99, ×1 / ×4 | 0.84 / 1.22 ms | ≤ 2.0 / 2.5 ms |
| terrain + fog draw calls (a pass with no entities), any zoom | (2 + ~41 path tiles) | ≤ 60 |
| total draw calls, default zoom | 1133 | ≤ 1200 |
| total draw calls, zoomed out | – | ≤ 1500 |
| triangles, zoomed out | – | ≤ 1.5 M |
| whole frame p95, ×1 | 7.92 ms | ≤ 10 ms |

Firefox and WebKit get the same budgets, relative to their own `stress` numbers from the same run. If the zoomed-out
draw calls or the whole-frame p95 break it, the next step is instancing enemy models and health bars (§11 step 8a).

The zoomed-out rows are the `zoomedOut` view's draw-call and triangle rows. Until the terrain step's no-entity pass,
the terrain and fog draw-call rows added up stand in for "terrain + fog": they count the same draws in a full scene.
On `bigmap`, with every region unlocked, the fog adds none.

The tail row is the table's `p99 sim + input + camera + minimap + hud`, read against the budget's absolute numbers.

**Minimap phase** (#421). The page mounts the minimap as `src/main.ts` does (`page/minimap.ts`) and updates it each
frame after render, as its own `minimap` phase, so its view outline sees the frame's camera. The judged tail adds up
every phase but render (`nonRender` in `stats.mjs`), so it holds the minimap. The minimap draws on a 2D canvas, so it
adds nothing to the WebGL draw-call and triangle rows. A `--base` older than the minimap (#418) has no
`createMinimap`: `run.mjs` builds that side with `page/no-minimap.ts` in place of `page/minimap.ts`, whose update does
nothing, and its result file records `info.minimap: false`. Against such a base the paired verdicts on the judged rows
show what the minimap costs, and can read "regression"; the minimap step is held to the budget's absolute numbers.

**Worst case on an older base** (#454). `bigmap` unlocks every region through `page/regions.ts` and makes every lane
live through `page/lane-schedule.ts`. A `--base` older than regions (#455) or the lane schedule (#450) has no
`Regions` or `laneOpenWave`, so `run.mjs` builds that side with `page/no-regions.ts` or `page/no-lane-schedule.ts` in
their place, which do nothing: that side walks the lanes its own map has live. Before #448 that is the old U alone,
so a paired run against such a base is a new baseline, not an A/A, and its verdicts show what the map change costs.

**Fog pass** (#461). The fog is flat scene geometry that `WorldView` owns (`docs/architecture/rendering.md`), not a
post-pass, so it runs inside the render phase and the page can't call it on its own. `page/fog.ts` wraps the per-frame
methods of `FogLayer` and `FogReveal` on their prototypes during `frames` (as `countOwners` hooks Three.js) and adds up
their time per frame: the mask bake and mesh rebuild on a change or reveal, the reveal's bookkeeping, the fog's
culling, and per enemy the cover check and the dot for each hidden one. Part of each timed span is the timer itself
(the second `performance.now()`, `Reflect.apply`, the rest args): 0.01–0.03 ms a frame over ~400 calls on the GPU
machine, several times the fog's own work. So each `frames` pass first times the same wrapper around an empty
method and records that cost per call, and the table's `fog (inside render)` row is net of it: mean and p99 per
frame of `ms − calls × cost`, then the wrapped calls per frame × the cost per call in µs (their product is what was taken off). The wrapper
runs warm in that loop, so the net is if anything high. Firefox and WebKit clamp the clock to tens of µs, so their
p99 is mostly clock steps. The row is part of render, so it isn't in the judged tail, and `compare.mjs` shows it
without a verdict. The wrapper costs about as much again outside its spans, all of it inside render and the whole
frame: against a base with fog both sides pay it; against an older base the head's frame rows carry it. Not in the
row: the sim's `inFog` checks in `EntitySync` and for effects, Three.js's submission of the fog's draws and the GPU's
fill of them. The `fog draw calls` row counts the `fog` owner's draws: one per fogged region in view. On `bigmap`
every region is unlocked, so it has no fog meshes and the timer shows what the fog costs with none in view, the
per-enemy cover check and the reveal's bookkeeping; `stress` keeps the start region alone unlocked, so its fog has
meshes in view and hidden enemies to splat. A `--base` older than the fog (#456) has no
`src/render/fog.ts`: `run.mjs` builds that side with `page/no-fog.ts`, which records no fog, and its rows read '–'.

Not in the bench yet; it comes with its own step, and the hook for it is in place:

- **Terrain and fog draw calls with no entities** (terrain step): a `drawStats` pass on a world without enemies,
  towers and projectiles.

## Judging a fix (#137)

On the branch, run `node scripts/bench/run.mjs --base main` and paste the comparison table it prints into the PR.
If `main` has moved on since the branch was cut, pass the branch's merge base instead (`--base $(git merge-base HEAD
origin/main)`): otherwise "before" includes other PRs' changes.
`--base <ref>` builds `<ref>`'s `src/` (and `assets/`, which `src/` imports icons from since #392) next to this checkout's (with this checkout's bench page and dependencies), and
measures both in the same browser per engine, in interleaved blocks: `--rounds` rounds (default 4) of before and after,
reversed every other round (before, after, after, before, …), `--runs` / `--rounds` timed runs per block after a
warm-up. It takes about twice as long as a plain run.
The oldest `<ref>` it builds is `19c15e2` (#357, the camera controller): the bench page imports the map data (#285),
the lane utilities (#338), the camera's default view (`src/cameraHolder.ts`, #332) and the camera controller with
`ZOOM_MIN` (`src/ui/camera.ts`, #357) from `src/`, and an older `src/` lacks the last. #331's baseline used `fe10459`
and #372's "before" `8433f31`; neither builds with today's page, so compare against `19c15e2` or newer instead.

Why interleave: frame times drift between invocations by more than the effects we look for (up to ~16% in Firefox
on a Mac with other agents running, #148), while each invocation's own run-to-run noise stays low. Two separate runs
of the same commit then read as regressions or wins. Interleaving puts slow drift on both sides equally.

For each engine and metric, `change = after / before − 1`. Frame rows compare the median of each run's own p50, p95
and p99 rather than percentiles pooled over all runs, so one stalled run (a GC pause, another process) can't move a
p99 by itself. The threshold is that engine's noise floor for the metric kind (`FLOORS` in `compare.mjs`): the largest
change seen between identical interleaved runs on a Mac with other agents running, with margin.

**Frames are padded to a fixed duty cycle** (#198). Each timed frame busy-waits, untimed, until 10 ms after it
started (`FRAME_PAD_MS` in `page/bench.ts`). Without it, a change that makes frames lighter leaves the main thread idle
for more of each 16.7 ms interval, macOS lowers its clock or moves it to an efficiency core, and every phase gets
slower: PR #199 made ×1 frames lighter, and Chromium ×1 p99 read +44% in every run while the unchanged sim phase inside
those frames got ~20% slower. With padding, both sides keep the same duty cycle whatever the code costs. 10 ms is above
every engine's padded p99 frame (≤ ~5 ms) and well under the frame budget, so it doesn't change how long a run takes.
It also makes frames faster and steadier than before (Chromium ×1 p50 ~3.7 → ~2.0 ms, Firefox ×1 p99 ~12 → ~4 ms), so
numbers from before #198 can't be compared with ones after it. Frame times are now a hot-core figure, lower than a
player's machine with light frames and idle time to clock down in would show: use them for before/after only, not as
what players get. Result files record the pad as `info.framePadMs`; files without it weren't padded.

**Tail rows: p99 of sim + input + HUD is judged; whole-frame p99, render p99 and p95 are shown but "not judged".**
Since #406 the judged tail also holds the camera phase, since #421 the minimap phase (`sim+input+camera+minimap+hud`
in the table), and the HUD phase the selection panel. The camera's `update` costs about 0.01 ms per frame at rest; the floors below were measured without
it.

**Camera views use the default view's floors.** Nobody has measured A/A floors for `zoomedOut` and `panning`; #406's
run is the first check. If a view's rows read past a floor on identical code, measure its own floors.

- **Render isn't judged** (#198). The render phase includes WebGL calls that block when the GPU's queue is full. When
  the work before render gets cheaper, more frames reach render while the GPU is still busy, so they block and the tail
  rises even though the frame did less. PR #197 cut Firefox's sim by 64% and its ×4 whole-frame p99 read +26% to +53%;
  a build that gave the saved sim time back with a busy-wait read −3.4%. So each frame's tail is judged on the phases
  the game's CPU work decides: sim + input + HUD per frame, p99 per run, median over the runs. Whole-frame p99 and
  render p99 stay in the table to read, without a verdict. The p50 rows are still judged on the whole frame, so a
  render-side cost that shows in the typical frame still fails.
- **p95 isn't judged** (#190). In Firefox and WebKit a run's whole-frame p95 lands in one of two modes about 40% apart
  (WebKit ×4: ~6.8 or ~9.8 ms before padding), and which one varies by page load and even by run: identical code read
  +19.5% and −19.6%. A change that only makes slow frames more frequent shows in the p95 row's change but gets no
  verdict.

The judged rows' floors come from three A/A runs with padding (#198): the largest changes were 4.6% (Chromium),
10.3% (Firefox) and 9.2% (WebKit). Chromium uses its p50 floor, 6%: a tail is no steadier than a median. Firefox's
10.3% came from QA's run on a busy Mac: two "before" runs stalled (per-run p99 2.3 and 6.8 ms against ~1.05), which
moved the median of 8 up a rank, and one side's runs span ~20% even without them. Dropping stalled runs wouldn't have
helped (−9.4% without them), so its floor is 15%, about 1.5× that. WebKit's sim + input + HUD tail lands on one of two levels per page load, up to 15.5% apart (×4: ~0.90 or ~1.04 ms), so
a side stuck on one level reads the whole gap; its floor is 17%. These are also the smallest tail changes the bench
flags. `compare.test.mjs` checks that a render-only tail rise (PR #197's shape) stays neutral, that a sim + input + HUD
rise just past each floor is a regression and just under it is neutral, that one stalled run stays neutral, and that a
flip of the p95 mode mix stays neutral. `stats.test.mjs` checks that the judged tail adds up sim, input and HUD and
leaves render out.

What judging without render gives up: a change that adds a slow render frame now and then (a shader compile, a buffer
re-upload) without moving p50 isn't flagged. Read the render p99 row for that; it's in every table.

- **Regression:** worse by more than the threshold in any engine, in any judged row. A fix may not regress any engine.
- **Neutral:** within the threshold.
- **Win:** better by more than the threshold. A big win in one engine is worth taking when the others are neutral.

Each side's own run-to-run spread isn't used here: it includes the drift between blocks, which interleaving cancels,
so it would overstate the noise. Re-measure `FLOORS` (several `--base HEAD` runs, the largest change per engine and
kind) if the machine, the scenario or the run counts change.

**`bigmap` uses the same floors** (#353). Four `--base HEAD --scenarios bigmap` runs on the GPU machine, one bench at
a time, gave these largest changes (Firefox sim: plain medians; see below):

| engine | sim | p50 | p99 sim + input + HUD | alloc |
|---|---|---|---|---|
| Chromium | 1.6% (7%) | 3.2% (6%); 7.9% loaded | 3.5% (6%); 3.7% loaded | 0.3% (2%) |
| Firefox | 3.9% (10%) | 2.7% (9%) | 2.4% (15%); 6.5% loaded | – |
| WebKit | 1.7% (6%) | 3.2% (9%) | 4.4% (17%) | – |

Today's floor in brackets. Three runs started and ended with a 1-minute load between 2.9 and 5.9. The other
("loaded") started at 3.0 but ended at 20.3 as other work started, and its absolute times were up to ~20% higher; its
Chromium ×4 p50 read −7.9%, past the 6% floor, so a quiet run was added. Every quiet change is under its floor, most by
half, so no floor changed. A fifth run on a busy machine (load 15–33, other browsers running) was dropped: its Firefox
sim + input + HUD p99 read −23%, the size of #331's +22.8% A/A flag, so that flag was most likely load rather than the
scene. `bigmap`'s tails need the quiet machine the floors assume.

`run.mjs --base` and `compare.mjs` exit 1 on any regression (or noisy metric, or a Firefox sim "one mode: rerun"), since both need action before the table
goes in a PR. `compare.mjs` also takes two separate result files (`before.json after.json`), for example a
`--sim-only` run against a full one. Frame rows then get "unpaired" instead of a verdict, because separate invocations
can't be trusted for frames. Sim and alloc rows get verdicts, against `simUnpaired` for sim (see below), with the
threshold raised to twice the larger run-to-run noise of the two files when that is above the floor, and "noisy: rerun" when a file's own sim noise is above
5% (rerun on a quieter machine). Alloc comes from one profiled run, so it is judged by the floor alone. It warns
when the two files used different `runs`, `rounds`, `warmup`, `ticks` or `frames`, or when "before" had uncommitted
changes in `src/`. Metrics missing from either file are skipped. Like `run.mjs`, it warns under the table when a file
has fewer timed runs per block than the defaults (a `--quick` run, or a low `--runs`), or a paired file fewer than 4
rounds (fewer blocks to find Firefox's sim modes in): the floors were measured at the defaults, so its verdicts don't
count for a PR.

Only one bench may run on the machine at a time. Other agents' normal load is what the floors allow for, but a second
bench running alongside moved interleaved frame rows by up to 40% in #148. `run.mjs` checks at startup and exits 1,
listing the other run, if one is going; wait for it and start again. `--force` skips the check. To check by hand (for
example before queueing a run), use `pgrep -fl '^[^ ]*node .*scripts/bench/run[.]mjs'`: it lists only processes whose
command is node, so not a shell (or the `pgrep` itself) whose command line mentions the script.

**Firefox sim: mode against mode** (#195). Firefox's sim runs in one of two modes about 15% apart (~0.27 and
~0.23 ms/tick on the reference machine (a laptop with a GPU); the gap has reached 17%). The mode is set per page load. In default runs most sides mix the modes,
but a side can stick in one mode, slow or fast, for every block. An interleaved
run loads each side four times, so the sides' medians can land a whole mode gap apart on identical code (−13.1% in one
run). A longer warm-up doesn't help, because the mode doesn't change within a load (#186).

So a paired Firefox sim row sorts each side's blocks into its fast mode (blocks within 8% of its fastest) and its slow
mode (within 8% of its slowest), compares fast with fast and slow with slow, and judges the smaller of the two changes
against a 10% floor. The metric names the mode it used. A real change moves both modes, so both comparisons see it; a
different mode mix between the sides moves at most one. When the two changes disagree in sign, the row reads
"modes disagree", shows both changes and the plain medians, and is neutral. In 19 A/A runs (#148, #190, #191, #195)
the judged change was at most 4.1%, where the medians moved by up to 13.1%.

**A side stuck in one mode** (its slow level less than 10% above its fast level, as "before" was in one default A/A run
of 19; non-default runs have also stuck fast) can't be placed: one of the two comparisons may be off by the whole mode
gap. With "before" stuck slow, a +20% regression reads fast about +3% and slow +20%, and taking the smaller would pass
regressions of up to about 28%. So when one side shows one mode, the row reads "one mode": it is judged on the smaller
change only if both changes pass 10% the same way (#148's spin: +96%, a regression), and reads **"one mode: rerun"**
(exit 1, like "noisy: rerun") if only one does. A stuck A/A with the full 17% gap reads about ±15% in one comparison,
so it asks for a rerun rather than giving a false verdict. When **both** sides show one mode, the two comparisons are
one number, and a change the size of the gap looks just like a mode swap, so the row always reads "one mode: rerun".

**On `bigmap`, Firefox's sim is judged on the plain medians** (#353, `SCENARIO_MODAL_SIM`). There each side's blocks
sat at one level, within 3–7% of each other on a quiet machine, so every one of the four A/A runs above read "one mode:
rerun". The plain medians moved by at most 3.9%, under the 10% sim floor, which also covers a rare slow block (one of
32 read 13% above its side). If `bigmap`'s Firefox sim starts showing two modes, this needs measuring again.

After "one mode: rerun", run the `--base` bench again. If a side sticks again, compare two `--sim-only` runs with
`compare.mjs before.json after.json` (unpaired, 5%).

- **Smallest change flagged, paired:** more than 10% in both modes, whatever the mode mix, plus block noise: with ±3%
  between blocks of one mode on both sides, a +15% change can read +8–10%. If one side is stuck in one mode, a change
  past 10% in either comparison reads "one mode: rerun"; if both are, it always reads "one mode: rerun".
- **Smallest change flagged, unpaired:** more than 5% (`simUnpaired`). A plain run loads the page once, right after
  launch, and lands in the same mode each time. For a sim-only fix, a `--sim-only` run on each commit compared with
  `compare.mjs before.json after.json` is the finer test in Firefox.

`compare.test.mjs` checks these: a flipped mode mix stays neutral, moving both modes by just over 10% is flagged, a
disagreeing row is not judged, a side stuck slow or fast asks for a rerun from an A/A up to a +20% regression, and two
stuck sides always ask for one.

What the floors could see in #148, before padding and before the tail rows dropped render: a 300 µs-per-tick
slowdown in one system reads as a sim regression in every engine (+108% to +219%) and as a ×4 frame regression in
Chromium and Firefox (+11% to +14%). In WebKit it stays under the ×4 frame floor (+7% against 9%). Then, frame rows
caught slowdowns of roughly a tenth of a frame or more. Now the judged tail rows catch much less: their floors are
about 0.03–0.11 ms per frame at ×1 and 0.07–0.24 ms at ×4 on padded frames. The sim row catches
smaller changes still.

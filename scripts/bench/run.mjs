#!/usr/bin/env node
/**
 * Cross-engine perf bench (#138): runs a seeded stress scenario in Chromium (V8), Firefox (SpiderMonkey) and WebKit
 * (JSC) through Playwright's library API, and prints a table and writes a JSON result file.
 *
 *   node scripts/bench/run.mjs                      # all three engines, default runs
 *   node scripts/bench/run.mjs --engines chromium   # a subset: chromium,firefox,webkit
 *   node scripts/bench/run.mjs --quick              # fewer runs and frames, for a smoke check (not for PR numbers)
 *   node scripts/bench/run.mjs --base main          # fix PRs: main's src/ against this checkout's, interleaved, with verdicts
 *   node scripts/bench/run.mjs --scenarios stress,bigmap   # each scenario in turn, one result file each
 *
 * Needs the browsers once: `pnpm exec playwright install chromium firefox webkit`.
 * Not part of CI: timing there is too noisy. Run it on an idle machine, plugged in, with nothing else heavy running.
 *
 * Options: --scenarios LIST (the scenes to bench, in order, from `page/`: stress, bigmap; default stress), --base REF (also bench REF's src/, at 19c15e2 (#357) or later, interleaved with this checkout's in one browser per engine, and print
 * compare.mjs's verdicts; see README), --runs N (timed runs per metric and side, default 9, or 8 with --base),
 * --rounds N (with --base: before/after blocks per engine, default 4; --runs must be a multiple), --warmup N (untimed
 * runs first, per block, default 2, or 1 with --base), --ticks N (sim steps per run, default 1200), --frames N (frames per run, default 300),
 * --sim-only (sim and its per-system breakdown only: quick iteration on a sim fix), --out FILE (default bench-results/<time>-<sha>.json), --port N (default: any free port), --no-profile
 * (skip Chromium's CPU, allocation and GC profiles), --headed, --force (start even if another run.mjs is running).
 *
 * What it measures, per engine (see scripts/bench/README.md for the scenario and how to read the numbers):
 *   sim     N stress steps in the page, so each engine's JIT runs the sim: median and spread over the runs.
 *   frame   full frames (sim, input, camera, render, UI) at ×1 and ×4: p50, p95 and p99 frame time, pooled over the
 *           runs, and each phase's p99 (and of every phase but render), plus the fog pass inside render (#461). Then
 *           ×1 again in each other camera view (`VIEWS` in page/bench.ts: zoomedOut, panning).
 *   draws   WebGL calls, triangles and draw calls per owner per frame, untimed, in every camera view.
 *   alloc   Chromium only: bytes allocated per tick and per frame (CDP heap sampling) and GC count and time (trace).
 *           Firefox and WebKit expose neither to Playwright.
 */
import { cpSync, createReadStream, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, extname, join, relative, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { chromium, firefox, webkit } from '@playwright/test';
import { build } from 'vite';
import { DEFAULT_ROUNDS, DEFAULT_RUNS, fewRunsWarning, formatComparison } from './compare.mjs';
import { formatTable, summarize, summarizeFrames } from './stats.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '../..');
const BASE64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

const { values: opts } = parseArgs({
  options: {
    engines: { type: 'string', default: 'chromium,firefox,webkit' },
    scenarios: { type: 'string', default: 'stress' },
    base: { type: 'string' },
    runs: { type: 'string' },
    rounds: { type: 'string' },
    warmup: { type: 'string' },
    ticks: { type: 'string', default: '1200' },
    frames: { type: 'string', default: '300' },
    out: { type: 'string' },
    port: { type: 'string', default: '0' },
    quick: { type: 'boolean', default: false },
    'sim-only': { type: 'boolean', default: false },
    'no-profile': { type: 'boolean', default: false },
    headed: { type: 'boolean', default: false },
    force: { type: 'boolean', default: false },
  },
});

// Two benches at once moved interleaved frame rows by up to 40% (#148), far past the floors, so refuse to start.
const others = otherBenches();
if (others.length > 0 && !opts.force) {
  console.error(`Another bench is running; wait for it to finish (or pass --force to run anyway):\n${others.map((line) => `  ${line}`).join('\n')}`);
  process.exit(1);
}

const paired = opts.base !== undefined;
const config = {
  runs: opts.quick ? (paired ? 2 : 3) : Number(opts.runs ?? (paired ? DEFAULT_RUNS.paired : DEFAULT_RUNS.single)),
  rounds: paired ? (opts.quick ? 2 : Number(opts.rounds ?? DEFAULT_ROUNDS)) : 1,
  warmup: opts.quick ? 1 : Number(opts.warmup ?? (paired ? 1 : 2)),
  ticks: opts.quick ? 300 : Number(opts.ticks),
  frames: opts.quick ? 60 : Number(opts.frames),
  profile: !opts['no-profile'] && !opts['sim-only'],
  simOnly: opts['sim-only'],
};
if (!Number.isInteger(config.runs / config.rounds)) throw new Error(`--runs (${config.runs}) must be a multiple of --rounds (${config.rounds})`);
const engines = opts.engines.split(',').map((name) => name.trim());
const ENGINES = { chromium, firefox, webkit };
for (const name of engines) if (!(name in ENGINES)) throw new Error(`unknown engine '${name}'`);
// The page knows the scenarios (`SCENARIOS` in page/bench.ts) and throws on an unknown one at its first `prepare`.
const scenarios = opts.scenarios.split(',').map((name) => name.trim());

const git = (...args) => execFileSync('git', args, { cwd: repo, encoding: 'utf8' }).trim();
const sha = git('rev-parse', '--short', 'HEAD');
const dirty = git('status', '--porcelain', '--', 'src').length > 0;

const distDir = join(repo, 'node_modules/.tmp/bench-dist');
rmSync(distDir, { recursive: true, force: true });
const sides = [];
if (paired) {
  const base = extractBase(opts.base);
  sides.push({ name: 'before', git: { sha: base.sha, dirty: false, branch: opts.base }, ...(await buildPage(base.page, 'before')) });
}
sides.push({ name: 'after', git: { sha, dirty, branch: git('rev-parse', '--abbrev-ref', 'HEAD') }, ...(await buildPage(join(here, 'page'), 'after')) });

const server = await serve(distDir, Number(opts.port));
for (const side of sides) side.url = `http://127.0.0.1:${server.address().port}/${side.name}/index.html`;

const date = new Date().toISOString();
const machine = machineInfo();

try {
  // One scenario at a time, every engine through it, so each scenario's result file is a whole run of its own.
  for (const scenario of scenarios) {
    const results = Object.fromEntries(
      sides.map((side) => [side.name, { version: 1, date, git: side.git, machine, config: { ...config, scenario }, engines: {} }]),
    );
    for (const name of engines) {
      console.error(`\n[${name}] ${scenario}: launching`);
      const perSide = await benchEngine(name, scenario);
      for (const side of sides) results[side.name].engines[name] = perSide[side.name];
    }
    report(scenario, results);
  }
} finally {
  server.close();
}

/** Writes a scenario's result file and prints its table, and with --base its verdicts. */
function report(scenario, results) {
  const stem = paired ? `${results.before.git.sha}-vs-${sha}` : sha;
  const outFile = resolve(outPath(stem, scenario));
  const output = paired ? { version: 1, paired: true, before: results.before, after: results.after } : results.after;
  mkdirSync(dirname(outFile), { recursive: true });
  writeFileSync(outFile, `${JSON.stringify(output, null, 2)}\n`);
  console.log(`\n${formatTable(results.after)}`);
  if (paired) {
    const { text, failing } = formatComparison(results.before, results.after, { paired: true });
    console.log(`\n${text}`);
    if (failing > 0) process.exitCode = 1;
  }
  // After the comparison, so it sits right under the verdicts it qualifies.
  const few = fewRunsWarning(config, { paired });
  if (few !== undefined) console.log(`\n${few}`);
  console.log(`\nWrote ${relative(process.cwd(), outFile)}`);
}

/** `--out` as given for a single scenario, with `-<scenario>` before its extension for several; by default always. */
function outPath(stem, scenario) {
  if (opts.out === undefined) return join(repo, 'bench-results', `${date.replace(/[:.]/g, '-')}-${stem}-${scenario}.json`);
  if (scenarios.length === 1) return opts.out;
  const ext = extname(opts.out);
  return `${opts.out.slice(0, opts.out.length - ext.length)}-${scenario}${ext}`;
}

/**
 * Other `node … scripts/bench/run.mjs` processes, as `pid command`. Matching on the command's first word being node skips
 * shells and editors whose command line merely mentions the script; our own ancestors (a `pnpm exec` wrapper) don't count.
 */
function otherBenches() {
  const rows = execFileSync('ps', ['-Ao', 'pid=,ppid=,args='], { encoding: 'utf8' })
    .split('\n')
    .map((line) => /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line))
    .filter((match) => match !== null)
    .map(([, pid, ppid, args]) => ({ pid: Number(pid), ppid: Number(ppid), args }));
  const parentOf = new Map(rows.map((row) => [row.pid, row.ppid]));
  const ours = new Set();
  for (let pid = process.pid; pid > 1 && !ours.has(pid); pid = parentOf.get(pid) ?? 1) ours.add(pid);
  return rows
    .filter((row) => !ours.has(row.pid) && /^\S*node\s.*scripts\/bench\/run\.mjs/.test(row.args))
    .map((row) => `${row.pid} ${row.args}`);
}

/**
 * `ref`'s `src/` (and `assets/`) with this checkout's bench page next to it, under node_modules so imports of `three` resolve to this
 * checkout's dependencies. The page has to be the same on both sides; only the game code differs.
 */
function extractBase(ref) {
  const baseSha = git('rev-parse', '--short', `${ref}^{commit}`);
  const root = join(repo, 'node_modules/.tmp/bench-base');
  rmSync(root, { recursive: true, force: true });
  mkdirSync(root, { recursive: true });
  // `src/` imports from `assets/` (the cost icons since #392); older refs have no `assets/`, and archiving a
  // missing path fails.
  const paths = ['src', 'assets'].filter((path) => git('ls-tree', '--name-only', baseSha, path) !== '');
  const tar = execFileSync('git', ['archive', '--format=tar', baseSha, ...paths], { cwd: repo, maxBuffer: 1 << 30 });
  execFileSync('tar', ['-x', '-C', root], { input: tar });
  const page = join(root, 'scripts/bench/page');
  cpSync(join(here, 'page'), page, { recursive: true });
  // Before the minimap (#418) `src/` has no `createMinimap`: build the page without one, so its minimap phase is empty.
  if (!readFileSync(join(root, 'src/ui/index.ts'), 'utf8').includes('createMinimap')) cpSync(join(page, 'no-minimap.ts'), join(page, 'minimap.ts'));
  // Before regions (#455) and the lane schedule (#450), `bigmap` builds with no-ops in their place: that base's scene.
  if (!readFileSync(join(root, 'src/sim/singletons.ts'), 'utf8').includes('export const Regions ')) cpSync(join(page, 'no-regions.ts'), join(page, 'regions.ts'));
  if (!readFileSync(join(root, 'src/sim/utils/lane.ts'), 'utf8').includes('export function laneOpenWave(')) cpSync(join(page, 'no-lane-schedule.ts'), join(page, 'lane-schedule.ts'));
  // Before the fog (#456) there is no fog pass to time: that side records no fog timer.
  if (!existsSync(join(root, 'src/render/fog.ts'))) cpSync(join(page, 'no-fog.ts'), join(page, 'fog.ts'));
  return { sha: baseSha, page };
}

// Unminified, so profiles name functions as in the source; minification renames locals, not properties, so the JIT
// sees the same shapes and call sites.
async function buildPage(root, name) {
  const outDir = join(distDir, name);
  await build({
    root,
    base: './',
    configFile: false,
    publicDir: false,
    logLevel: 'warn',
    build: { outDir, emptyOutDir: true, target: 'es2023', minify: false, sourcemap: true },
  });
  return { sourceMaps: readSourceMaps(outDir) };
}

/**
 * Block order for one engine: `rounds` rounds of every side, reversed on odd rounds (ABBA…), so drift that is linear in
 * time lands equally on both sides instead of on whichever ran second.
 */
function blockOrder() {
  const order = [];
  for (let round = 0; round < config.rounds; round++) order.push(...(round % 2 === 0 ? sides : [...sides].reverse()));
  return order;
}

/** All sides in one browser, interleaved in blocks; per side, the same result shape as a single run. */
async function benchEngine(name, scenario) {
  const browser = await ENGINES[name].launch(launchOptions(name));
  const runsPerBlock = config.runs / config.rounds;
  const acc = Object.fromEntries(sides.map((side) => [side.name, { sim: [], breakdowns: [], sync: [], x1: [], x4: [], views: {} }]));
  const out = {};
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
    const page = await context.newPage();
    // An error in the page (a listener that throws, #405) means it isn't running frames as the game does: stop the run
    // rather than report numbers from it.
    const pageErrors = [];
    page.on('pageerror', (error) => {
      console.error(`[${name}] page error: ${error.message}`);
      pageErrors.push(error.message);
    });
    const failOnPageErrors = () => {
      if (pageErrors.length > 0) throw new Error(`[${name}] ${pageErrors.length} page error(s), first: ${pageErrors[0]}; the bench page is broken, so this run measures nothing`);
    };
    const order = blockOrder();
    for (const [index, side] of order.entries()) {
      await open(page, side.url, scenario);
      failOnPageErrors();
      const runs = acc[side.name];
      // The camera passes besides the default (`VIEWS` in page/bench.ts): frames ×1 and drawStats each.
      const views = (await page.evaluate(() => window.__bench.views)).filter((view) => view !== 'default');
      const call = (fn, args, speed = 1) => async () => {
        await page.evaluate((args) => window.__bench.prepare(args), { scenario, speed });
        return page.evaluate(([fn, args]) => window.__bench[fn](args), [fn, args]);
      };
      runs.sim.push(...(await repeat(call('sim', { ticks: config.ticks }), runsPerBlock)));
      runs.breakdowns.push(...(await repeat(call('simBreakdown', { ticks: config.ticks }), Math.ceil(3 / config.rounds))));
      if (!config.simOnly) {
        runs.sync.push(...(await repeat(call('sceneSync', { frames: config.frames }), runsPerBlock)));
        for (const speed of [1, 4]) runs[`x${speed}`].push(...(await repeat(call('frames', { frames: config.frames }, speed), runsPerBlock)));
        // ×1 only: ×4 adds sim steps, which no view changes.
        for (const view of views) (runs.views[view] ??= []).push(...(await repeat(call('frames', { frames: config.frames, view }), runsPerBlock)));
      }
      failOnPageErrors();
      console.error(`[${name}] ${side.name}: block ${index + 1}/${order.length}`);
      if (order.indexOf(side, index + 1) !== -1) continue;

      // The side's last block: untimed passes and the summary.
      const info = await page.evaluate(() => window.__bench.info());
      info.browserVersion = browser.version();
      if (/swiftshader|llvmpipe|software/i.test(info.webgl)) console.error(`[${name}] WARNING: software WebGL (${info.webgl}); frame times are not representative`);
      console.error(`[${name}] ${side.name}: ${browser.version()}, WebGL: ${info.webgl}, timer ${info.timerResolutionMs.toFixed(3)} ms, isolated ${info.crossOriginIsolated}`);
      const hashes = [...new Set(runs.sim.map((run) => run.hash))];
      const engine = {
        info,
        sim: {
          msPerTick: summarize(runs.sim.map((run) => run.ms / config.ticks)),
          hashes,
          deterministic: hashes.length === 1,
          last: { ...runs.sim.at(-1), ms: undefined },
          systemsMsPerTick: medianBreakdown(runs.breakdowns, config.ticks),
        },
      };
      if (!config.simOnly) {
        engine.sceneSyncMsPerFrame = summarize(runs.sync.map((run) => run.ms / config.frames));
        engine.frames = { x1: summarizeFrames(runs.x1), x4: summarizeFrames(runs.x4) };
        engine.draws = await call('drawStats', { frames: 30 })();
        engine.views = {};
        for (const view of views) {
          engine.views[view] = { frames: { x1: summarizeFrames(runs.views[view]) }, draws: await call('drawStats', { frames: 30, view })() };
        }
        if (name === 'chromium' && config.profile) engine.chromium = await chromiumProfiles(browser, page, side.sourceMaps, scenario);
      }
      failOnPageErrors();
      out[side.name] = engine;
    }
    await context.close();
    return out;
  } finally {
    await browser.close();
  }
}

/**
 * Loads a side's page and mounts it for `scenario`. The pointer rests over the field (on the path, between towers,
 * clear of the edge-scroll band), so input re-picks every frame as in play.
 */
async function open(page, url, scenario) {
  await page.goto(url);
  await page.waitForFunction(() => window.__bench !== undefined);
  await page.evaluate((scenario) => window.__bench.mount({ scenario }), scenario);
  await page.mouse.move(600, 380);
  await page.mouse.move(640, 400);
}

async function repeat(run, runs) {
  for (let i = 0; i < config.warmup; i++) await run();
  const results = [];
  for (let i = 0; i < runs; i++) results.push(await run());
  return results;
}

function launchOptions(name) {
  const options = { headless: !opts.headed };
  if (name === 'chromium') {
    // Headless Chromium falls back to SwiftShader (software GL) unless told to use the GPU.
    options.args = ['--enable-gpu', '--ignore-gpu-blocklist', ...(process.platform === 'darwin' ? ['--use-angle=metal'] : [])];
  }
  if (name === 'firefox') {
    // Full-precision performance.now(); the default rounds it, which hides sub-millisecond frame phases.
    options.firefoxUserPrefs = { 'privacy.reduceTimerPrecision': false };
  }
  return options;
}

function medianBreakdown(runs, ticks) {
  const out = {};
  for (const key of Object.keys(runs[0])) out[key] = summarize(runs.map((run) => run[key] / ticks)).median;
  return out;
}

/** Chromium-only: CPU profile, sampled allocations and GC events, each over one sim run and one ×4 frames run. */
async function chromiumProfiles(browser, page, sourceMaps, scenario) {
  const cdp = await page.context().newCDPSession(page);
  const prepare = (speed) => page.evaluate((args) => window.__bench.prepare(args), { scenario, speed });
  const runs = {
    sim: { units: config.ticks, speed: 1, run: () => page.evaluate((ticks) => window.__bench.sim({ ticks }), config.ticks) },
    framesX4: { units: config.frames, speed: 4, run: () => page.evaluate((frames) => window.__bench.frames({ frames }), config.frames) },
  };

  const out = {};
  for (const [label, { units, speed, run }] of Object.entries(runs)) {
    await prepare(speed);
    await cdp.send('Profiler.enable');
    await cdp.send('Profiler.setSamplingInterval', { interval: 100 });
    await cdp.send('Profiler.start');
    await run();
    const { profile } = await cdp.send('Profiler.stop');
    await cdp.send('Profiler.disable');

    // Sampled allocations, including objects that later died in minor or major GCs: everything allocated.
    await prepare(speed);
    await cdp.send('HeapProfiler.enable');
    await cdp.send('HeapProfiler.collectGarbage');
    await cdp.send('HeapProfiler.startSampling', {
      samplingInterval: 512,
      includeObjectsCollectedByMajorGC: true,
      includeObjectsCollectedByMinorGC: true,
    });
    await run();
    const { profile: heap } = await cdp.send('HeapProfiler.stopSampling');
    await cdp.send('HeapProfiler.disable');

    await prepare(speed);
    await browser.startTracing(page, { categories: ['devtools.timeline', 'v8', 'disabled-by-default-v8.gc'] });
    await run();
    const trace = JSON.parse((await browser.stopTracing()).toString('utf8'));

    out[label] = { units, cpuTop: topSelf(profile, 30, sourceMaps), alloc: allocSummary(heap, units, sourceMaps), gc: gcSummary(trace, units) };
  }
  await cdp.detach();
  return out;
}

function locate(callFrame, sourceMaps) {
  if (!callFrame.url) return callFrame.functionName || '(native)';
  const file = callFrame.url.split('/').pop();
  const map = sourceMaps[file];
  const where = map ? originalPosition(map, callFrame.lineNumber, callFrame.columnNumber) : file;
  return `${callFrame.functionName || '(anonymous)'} ${where}`;
}

function topSelf(profile, n, sourceMaps) {
  const byId = new Map(profile.nodes.map((node) => [node.id, node]));
  const self = new Map();
  let total = 0;
  for (let i = 0; i < profile.samples.length; i++) {
    const dt = profile.timeDeltas[i] ?? 0;
    total += dt;
    const key = locate(byId.get(profile.samples[i]).callFrame, sourceMaps);
    self.set(key, (self.get(key) ?? 0) + dt);
  }
  return [...self.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, n)
    .map(([fn, us]) => ({ fn, selfMs: us / 1000, share: us / total }));
}

function allocSummary(heap, units, sourceMaps) {
  const bySite = new Map();
  let total = 0;
  const visit = (node) => {
    if (node.selfSize > 0) {
      const key = locate(node.callFrame, sourceMaps);
      bySite.set(key, (bySite.get(key) ?? 0) + node.selfSize);
      total += node.selfSize;
    }
    for (const child of node.children) visit(child);
  };
  visit(heap.head);
  return {
    totalBytes: total,
    bytesPerUnit: total / units,
    top: [...bySite.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 20)
      .map(([site, bytes]) => ({ site, bytesPerUnit: bytes / units, share: bytes / total })),
  };
}

function gcSummary(trace, units) {
  const events = trace.traceEvents ?? trace;
  const gcs = { minor: { count: 0, ms: 0 }, major: { count: 0, ms: 0 } };
  for (const event of events) {
    if (event.ph !== 'X') continue;
    const kind = event.name === 'MinorGC' || event.name === 'MinorMS' ? 'minor' : event.name === 'MajorGC' ? 'major' : undefined;
    if (kind === undefined) continue;
    gcs[kind].count++;
    gcs[kind].ms += (event.dur ?? 0) / 1000;
  }
  return { ...gcs, msPerUnit: (gcs.minor.ms + gcs.major.ms) / units };
}

/** The bundle's source maps, decoded, so profiles name source files and lines instead of bundle offsets. */
function readSourceMaps(dir) {
  const out = {};
  const assets = join(dir, 'assets');
  for (const file of readdirSync(assets)) {
    if (extname(file) !== '.map') continue;
    const map = JSON.parse(readFileSync(join(assets, file), 'utf8'));
    const sources = map.sources.map((source) => source.replace(/^(\.\.\/)+/, '').replace(/^.*node_modules\/(\.pnpm\/[^/]+\/node_modules\/)?/, ''));
    out[file.replace(/\.map$/, '')] = { sources, lines: decodeMappings(map.mappings) };
  }
  return out;
}

/** Source map v3 `mappings` to, per generated line, segments of [generatedColumn, sourceIndex, originalLine]. */
function decodeMappings(mappings) {
  const lines = [];
  let source = 0;
  let originalLine = 0;
  for (const line of mappings.split(';')) {
    const segments = [];
    let column = 0;
    for (const segment of line.split(',')) {
      if (segment === '') continue;
      const fields = [];
      let value = 0;
      let shift = 0;
      for (const char of segment) {
        const digit = BASE64.indexOf(char);
        value += (digit & 31) << shift;
        if (digit & 32) {
          shift += 5;
          continue;
        }
        fields.push(value & 1 ? -(value >>> 1) : value >>> 1);
        value = 0;
        shift = 0;
      }
      column += fields[0];
      if (fields.length >= 4) {
        source += fields[1];
        originalLine += fields[2];
        segments.push([column, source, originalLine]);
      }
    }
    lines.push(segments);
  }
  return lines;
}

/** `file:line` in the source for a zero-based bundle position. */
function originalPosition(map, line, column) {
  const segments = map.lines[line] ?? [];
  let found;
  for (const segment of segments) {
    if (segment[0] > column) break;
    found = segment;
  }
  found ??= segments[0];
  return found ? `${map.sources[found[1]]}:${found[2] + 1}` : '?';
}

function machineInfo() {
  const cpu = (() => {
    try {
      return execFileSync('sysctl', ['-n', 'machdep.cpu.brand_string'], { encoding: 'utf8' }).trim();
    } catch {
      return process.arch;
    }
  })();
  return { platform: process.platform, cpu, node: process.version };
}

/**
 * Static server for the built page. Cross-origin isolation (COOP and COEP) gets every engine its finest
 * `performance.now()`, which the frame percentiles need.
 */
function serve(root, port) {
  const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json' };
  return new Promise((resolveServer) => {
    const server = createServer((req, res) => {
      const path = join(root, decodeURIComponent(new URL(req.url, 'http://x').pathname));
      if (!path.startsWith(root) || !statSync(path, { throwIfNoEntry: false })?.isFile()) {
        res.writeHead(404).end();
        return;
      }
      res.writeHead(200, {
        'Content-Type': types[extname(path)] ?? 'application/octet-stream',
        'Cross-Origin-Opener-Policy': 'same-origin',
        'Cross-Origin-Embedder-Policy': 'require-corp',
      });
      createReadStream(path).pipe(res);
    });
    server.listen(port, '127.0.0.1', () => resolveServer(server));
  });
}

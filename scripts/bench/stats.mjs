/** Statistics and table formatting shared by run.mjs and compare.mjs. */
import { drawCalls, fogDrawCalls, terrainDrawCalls } from './page/draws.ts';

export function quantile(sorted, q) {
  if (sorted.length === 0) return Number.NaN;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

export function percentiles(values, ps) {
  const sorted = [...values].sort((a, b) => a - b);
  return Object.fromEntries(ps.map((p) => [`p${p}`, quantile(sorted, p / 100)]));
}

/**
 * Median, range and noise of a set of runs. `noise` is the interquartile range over the median: the run-to-run
 * spread a before/after comparison has to beat (see compare.mjs).
 */
export function summarize(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const median = quantile(sorted, 0.5);
  return {
    median,
    min: sorted[0],
    max: sorted.at(-1),
    noise: (quantile(sorted, 0.75) - quantile(sorted, 0.25)) / median,
    runs: values,
  };
}

/**
 * A run's per-frame times for each phase, plus `nonRender` (every phase but render: sim, input, camera (#406),
 * minimap (#421) and HUD): the part of the frame the game's own CPU work decides. Render also holds WebGL calls that block on GPU
 * back-pressure, so its tail can rise when the work before it gets cheaper (#198).
 */
function phaseTimes(run) {
  const others = Object.entries(run.phases).filter(([phase]) => phase !== 'render').map(([, ms]) => ms);
  return { ...run.phases, nonRender: run.phases.sim.map((_, i) => others.reduce((sum, ms) => sum + ms[i], 0)) };
}

/** Frame runs from `__bench.frames`: pooled and per-run percentiles, for the whole frame and per phase. */
export function summarizeFrames(runs) {
  const pooled = runs.flatMap((run) => run.times);
  const intervals = runs.flatMap((run) => run.intervals);
  const perRun = runs.map(phaseTimes);
  const phaseNames = Object.keys(perRun[0]);
  const mean = (values) => values.reduce((a, b) => a + b, 0) / values.length;
  const phasesMsPerFrame = Object.fromEntries(Object.keys(runs[0].phases).map((phase) => [phase, mean(perRun.flatMap((run) => run[phase]))]));
  const p99 = (values) => percentiles(values, [99]).p99;
  return {
    ...percentiles(pooled, [50, 95, 99]),
    mean: mean(pooled),
    // Each run's own percentiles: their spread is the run-to-run noise, and their medians are what an interleaved
    // comparison judges, since one stalled run moves a pooled p99 but not the median of the runs' p99s.
    p50PerRun: summarize(runs.map((run) => percentiles(run.times, [50]).p50)),
    p95PerRun: summarize(runs.map((run) => percentiles(run.times, [95]).p95)),
    p99PerRun: summarize(runs.map((run) => percentiles(run.times, [99]).p99)),
    phasesMsPerFrame,
    // Each phase's p99, pooled and per run, like the whole frame's. The per-run medians are what compare.mjs judges.
    phasesP99: Object.fromEntries(phaseNames.map((phase) => [phase, p99(perRun.flatMap((run) => run[phase]))])),
    phasesP99PerRun: Object.fromEntries(phaseNames.map((phase) => [phase, summarize(perRun.map((run) => p99(run[phase])))])),
    rafIntervalP50: percentiles(intervals, [50]).p50,
    enemiesAtEnd: runs.at(-1).enemies,
    fog: summarizeFog(runs),
  };
}

/**
 * The fog pass inside render (#461, `page/fog.ts`), net of the timer's own cost inside each span (`calls` × the run's
 * calibrated `overheadMs`): mean and p99 per frame, pooled and per run, wrapped calls per frame, and the median cost
 * per call. Undefined for a side without fog (`page/no-fog.ts`) or a file without the calibration. Not in
 * `nonRender`: it is part of render.
 */
function summarizeFog(runs) {
  if (runs.some((run) => run.fog?.overheadMs === undefined)) return undefined;
  const mean = (values) => values.reduce((a, b) => a + b, 0) / values.length;
  const p99 = (values) => percentiles(values, [99]).p99;
  const net = runs.map(({ fog }) => fog.ms.map((ms, i) => ms - fog.calls[i] * fog.overheadMs));
  return {
    msPerFrame: mean(net.flat()),
    p99: p99(net.flat()),
    p99PerRun: summarize(net.map(p99)),
    callsPerFrame: mean(runs.flatMap((run) => run.fog.calls)),
    overheadMsPerCall: summarize(runs.map((run) => run.fog.overheadMs)).median,
  };
}

const ms = (value, digits = 2) => (Number.isFinite(value) ? value.toFixed(digits) : '–');
const pct = (value) => (Number.isFinite(value) ? `${(value * 100).toFixed(1)}%` : '–');
const thousands = (value) => (Number.isFinite(value) ? Math.round(value).toLocaleString('en-US') : '–');
const kb = (bytes) => (Number.isFinite(bytes) ? `${(bytes / 1024).toFixed(1)} KB` : '–');

export function markdownTable(header, rows) {
  return [`| ${header.join(' | ')} |`, `|${header.map(() => '---').join('|')}|`, ...rows.map((row) => `| ${row.join(' | ')} |`)].join('\n');
}

/** A frame's phases as the table shows them; `camera` is missing (–) in files from before #406, `minimap` before #421. */
const PHASE_COLUMNS = ['sim', 'input', 'camera', 'render', 'minimap', 'hud'];

/** formatTable rows for one view's frames (`framesOf(engine)`) at `speeds`, labels starting with `prefix`. */
function frameRows(prefix, framesOf, speeds) {
  const phases = (values) => PHASE_COLUMNS.map((phase) => ms(values[phase])).join(' / ');
  return speeds.flatMap((speed) => {
    const label = `${prefix}frame ×${speed.slice(1)}`;
    const of = (e) => framesOf(e)[speed];
    return [
      [`${label} p50 / p95 / p99 ms`, (e) => `${ms(of(e).p50)} / ${ms(of(e).p95)} / ${ms(of(e).p99)}`],
      [`${label} noise (p50 IQR/median)`, (e) => pct(of(e).p50PerRun.noise)],
      [`${label} phases mean ${PHASE_COLUMNS.join(' / ')} ms`, (e) => phases(of(e).phasesMsPerFrame)],
      [`${label} phases p99 ${PHASE_COLUMNS.join(' / ')} ms`, (e) => phases(of(e).phasesP99)],
      [`${label} p99 sim + input + camera + minimap + hud ms`, (e) => ms(of(e).phasesP99.nonRender)],
      // Inside render, net of the timer; missing (–) on a side without fog and in files without the calibration.
      [
        `${label} fog (inside render) net mean / p99 ms, calls × timer µs`,
        (e) => `${ms(of(e).fog.msPerFrame, 3)} / ${ms(of(e).fog.p99, 3)}, ${ms(of(e).fog.callsPerFrame, 0)} × ${ms(of(e).fog.overheadMsPerCall * 1000, 3)}`,
      ],
    ];
  });
}

/** formatTable rows for one view's `drawStats` (`drawsOf(engine)`), labels starting with `prefix`. */
function drawRows(prefix, drawsOf) {
  return [
    [`${prefix}WebGL draw calls (instanced included) / program switches per frame`, (e) => `${drawCalls(drawsOf(e).perFrame)} / ${Math.round(drawsOf(e).perFrame.useProgram)}`],
    // Missing (–) in files from before #406.
    [`${prefix}terrain draw calls per frame`, (e) => String(terrainDrawCalls(drawsOf(e).ownersPerFrame))],
    [`${prefix}fog draw calls per frame`, (e) => String(fogDrawCalls(drawsOf(e).ownersPerFrame))],
    // Missing (–) in files from before #331.
    [`${prefix}triangles per frame`, (e) => thousands(drawsOf(e).trianglesPerFrame)],
  ];
}

/** The bench's headline table, as Markdown so it pastes into a PR. */
export function formatTable(result) {
  const names = Object.keys(result.engines);
  const engine = (name) => result.engines[name];
  const views = [...new Set(names.flatMap((name) => Object.keys(engine(name).views ?? {})))];
  const rows = [
    ['sim ms/tick (median)', (e) => ms(e.sim.msPerTick.median, 3)],
    ['sim noise (IQR/median)', (e) => pct(e.sim.msPerTick.noise)],
    ...frameRows('', (e) => e.frames, ['x1', 'x4']),
    ...drawRows('', (e) => e.draws),
    ...views.flatMap((view) => [...frameRows(`${view}: `, (e) => e.views[view].frames, ['x1']), ...drawRows(`${view}: `, (e) => e.views[view].draws)]),
    ['render scene sync ms/frame (no WebGL)', (e) => ms(e.sceneSyncMsPerFrame.median, 3)],
    ['alloc per tick (sim)', (e) => (e.chromium ? kb(e.chromium.sim.alloc.bytesPerUnit) : 'n/a')],
    ['alloc per frame (×4)', (e) => (e.chromium ? kb(e.chromium.framesX4.alloc.bytesPerUnit) : 'n/a')],
    [
      'GC per 1000 frames (×4): minor / major, ms',
      (e) => {
        if (!e.chromium) return 'n/a';
        const { gc, units } = e.chromium.framesX4;
        const per = 1000 / units;
        return `${ms(gc.minor.count * per, 0)} / ${ms(gc.major.count * per, 0)}, ${ms((gc.minor.ms + gc.major.ms) * per, 1)} ms`;
      },
    ],
    ['deterministic across runs', (e) => (e.sim.deterministic ? `yes (${e.sim.hashes[0]})` : `NO (${e.sim.hashes.join(', ')})`)],
  ];
  const header = ['', ...names.map((name) => `${name} ${engine(name).info.browserVersion}`)];
  // A --sim-only result has no frame metrics: those cells read '–'.
  const safe = (cell, e) => {
    try {
      return cell(e);
    } catch {
      return '–';
    }
  };
  const table = markdownTable(header, rows.map(([label, cell]) => [label, ...names.map((name) => safe(cell, engine(name)))]));

  const systems = Object.keys(engine(names[0]).sim.systemsMsPerTick);
  const breakdown = markdownTable(
    ['sim µs/tick by system', ...names],
    systems.map((system) => [system, ...names.map((name) => (engine(name).sim.systemsMsPerTick[system] * 1000).toFixed(1))]),
  );
  const { git, machine, config } = result;
  const caption = `${config.scenario ?? 'stress'}: ${git.sha}${git.dirty ? ' (dirty)' : ''} on ${git.branch}, ${machine.cpu}; ${config.runs} runs${config.rounds > 1 ? ` in ${config.rounds} interleaved rounds` : ''} after ${config.warmup} warm-up${config.rounds > 1 ? ' each' : ''}, ${config.ticks} ticks, ${config.frames} frames per run`;
  return `${caption}\n\n${table}\n\n${breakdown}`;
}

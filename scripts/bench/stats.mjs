/** Statistics and table formatting shared by run.mjs and compare.mjs. */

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

const ms = (value, digits = 2) => (Number.isFinite(value) ? value.toFixed(digits) : '–');
const pct = (value) => (Number.isFinite(value) ? `${(value * 100).toFixed(1)}%` : '–');
const kb = (bytes) => (Number.isFinite(bytes) ? `${(bytes / 1024).toFixed(1)} KB` : '–');

export function markdownTable(header, rows) {
  return [`| ${header.join(' | ')} |`, `|${header.map(() => '---').join('|')}|`, ...rows.map((row) => `| ${row.join(' | ')} |`)].join('\n');
}

/** The bench's headline table, as Markdown so it pastes into a PR. */
export function formatTable(result) {
  const names = Object.keys(result.engines);
  const engine = (name) => result.engines[name];
  const rows = [
    ['sim ms/tick (median)', (e) => ms(e.sim.msPerTick.median, 3)],
    ['sim noise (IQR/median)', (e) => pct(e.sim.msPerTick.noise)],
    ['frame ×1 p50 / p95 / p99 ms', (e) => `${ms(e.frames.x1.p50)} / ${ms(e.frames.x1.p95)} / ${ms(e.frames.x1.p99)}`],
    ['frame ×1 noise (p50 IQR/median)', (e) => pct(e.frames.x1.p50PerRun.noise)],
    ['frame ×4 p50 / p95 / p99 ms', (e) => `${ms(e.frames.x4.p50)} / ${ms(e.frames.x4.p95)} / ${ms(e.frames.x4.p99)}`],
    ['frame ×4 noise (p50 IQR/median)', (e) => pct(e.frames.x4.p50PerRun.noise)],
    ...['x1', 'x4'].flatMap((speed) => {
      const label = `frame ×${speed.slice(1)}`;
      const phases = (values) => ['sim', 'input', 'render', 'hud'].map((phase) => ms(values[phase])).join(' / ');
      return [
        [`${label} phases mean sim / input / render / hud ms`, (e) => phases(e.frames[speed].phasesMsPerFrame)],
        [`${label} phases p99 sim / input / render / hud ms`, (e) => phases(e.frames[speed].phasesP99)],
        [`${label} p99 sim + input + hud ms`, (e) => ms(e.frames[speed].phasesP99.nonRender)],
      ];
    }),
    ['WebGL draw calls / program switches per frame', (e) => `${Math.round(e.draws.perFrame.drawElements + e.draws.perFrame.drawArrays)} / ${Math.round(e.draws.perFrame.useProgram)}`],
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
  const caption = `${git.sha}${git.dirty ? ' (dirty)' : ''} on ${git.branch}, ${machine.cpu}; ${config.runs} runs${config.rounds > 1 ? ` in ${config.rounds} interleaved rounds` : ''} after ${config.warmup} warm-up${config.rounds > 1 ? ' each' : ''}, ${config.ticks} ticks, ${config.frames} frames per run`;
  return `${caption}\n\n${table}\n\n${breakdown}`;
}

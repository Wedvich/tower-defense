import { describe, expect, it } from 'vitest';
import { summarizeFrames } from './stats.mjs';

const FRAMES = 100;
const BASE = { sim: 0.5, input: 0.05, camera: 0.02, render: 2, minimap: 0.03, hud: 0.01 };

/**
 * A `__bench.frames` result with every phase flat at BASE, except `spikes`: { phase: [ms added, frame indices] }.
 * Three spiked frames out of 100 put each run's p99 inside the spike.
 */
function run(spikes = {}) {
  const phases = Object.fromEntries(
    Object.entries(BASE).map(([phase, ms]) => {
      const [extra, frames] = spikes[phase] ?? [0, []];
      return [phase, Array.from({ length: FRAMES }, (_, i) => ms + (frames.includes(i) ? extra : 0))];
    }),
  );
  const times = phases.sim.map((_, i) => Object.values(phases).reduce((sum, ms) => sum + ms[i], 0));
  return { times, intervals: times.map(() => 1000 / 60), phases, enemies: 200 };
}

const close = (value, expected) => expect(value).toBeCloseTo(expected, 6);

describe('summarizeFrames phase tails', () => {
  // Render spikes on some frames, HUD spikes on others, as a GPU stall and a slow DOM update would be.
  const runs = Array.from({ length: 5 }, () => run({ render: [5, [10, 40, 70]], hud: [1, [20, 50, 80]] }));
  const frames = summarizeFrames(runs);
  const nonRender = BASE.sim + BASE.input + BASE.camera + BASE.minimap + BASE.hud;

  it('puts sim, input, minimap and HUD in the non-render tail, and leaves render out', () => {
    // Follows the HUD spike (dropping HUD would read ~0.55 ms) and ignores the render one (adding it would read ~7 ms).
    close(frames.phasesP99.nonRender, nonRender + 1);
    close(frames.phasesP99PerRun.nonRender.median, nonRender + 1);
    for (const value of frames.phasesP99PerRun.nonRender.runs) close(value, nonRender + 1);
  });

  for (const phase of ['camera', 'minimap']) {
    it(`puts the ${phase} phase in the non-render tail`, () => {
      // A spike above the HUD one: the tail follows it (leaving the phase out would read the HUD's +1).
      const spiked = summarizeFrames(Array.from({ length: 5 }, () => run({ hud: [1, [20, 50, 80]], [phase]: [2, [30, 60, 90]] })));
      close(spiked.phasesP99PerRun.nonRender.median, nonRender + 2);
      close(spiked.phasesP99[phase], BASE[phase] + 2);
      close(spiked.phasesMsPerFrame[phase], BASE[phase] + (2 * 3) / FRAMES);
    });
  }

  it('keeps the render spike in the render tail', () => {
    close(frames.phasesP99.render, BASE.render + 5);
    close(frames.phasesP99PerRun.render.median, BASE.render + 5);
    close(frames.phasesP99.hud, BASE.hud + 1);
    close(frames.phasesP99.sim, BASE.sim);
    // The whole frame holds both spikes, so it follows the larger one.
    close(frames.p99, nonRender + BASE.render + 5);
  });

  it('takes per-phase means over every frame', () => {
    close(frames.phasesMsPerFrame.render, BASE.render + (5 * 3) / FRAMES);
    close(frames.phasesMsPerFrame.hud, BASE.hud + (1 * 3) / FRAMES);
    close(frames.phasesMsPerFrame.sim, BASE.sim);
  });

  it('lets one stalled run move the pooled tail but not the median of the runs', () => {
    // One run in five has a sim stall on 8 frames: enough to put the pooled p99 (the top 5 of 500 frames) inside it.
    const stalled = summarizeFrames([run({ sim: [4, [1, 2, 3, 4, 5, 6, 7, 8]] }), run(), run(), run(), run()]);
    const flat = BASE.sim + BASE.input + BASE.camera + BASE.minimap + BASE.hud;
    expect(stalled.phasesP99.nonRender).toBeGreaterThan(flat + 1);
    close(stalled.phasesP99PerRun.nonRender.median, flat);
  });
});

describe('summarizeFrames fog pass (#461)', () => {
  const CALLS = 400;
  /**
   * `run()` with a fog pass inside render: `ms` per frame of the fog's own, `spike` more on frames 10, 40 and 70, and
   * CALLS wrapped calls whose timer costs `overheadMs` each, as `page/fog.ts` records them.
   */
  const withFog = (ms, spike, overheadMs = 0.0001) => ({
    ...run(),
    fog: {
      ms: Array.from({ length: FRAMES }, (_, i) => ms + ([10, 40, 70].includes(i) ? spike : 0) + CALLS * overheadMs),
      calls: Array.from({ length: FRAMES }, () => CALLS),
      overheadMs,
    },
  });

  it("sums the fog pass per frame net of the timer's cost and keeps it out of the judged tail", () => {
    // Each run calibrates its own timer cost; the net takes off each run's own.
    const frames = summarizeFrames([0.0001, 0.00012, 0.00008, 0.0001, 0.00011].map((overheadMs) => withFog(0.05, 1, overheadMs)));
    close(frames.fog.msPerFrame, 0.05 + (1 * 3) / FRAMES);
    close(frames.fog.p99, 1.05);
    close(frames.fog.p99PerRun.median, 1.05);
    close(frames.fog.callsPerFrame, CALLS);
    close(frames.fog.overheadMsPerCall, 0.0001);
    close(frames.phasesP99.nonRender, BASE.sim + BASE.input + BASE.camera + BASE.minimap + BASE.hud);
    expect(Object.keys(frames.phasesP99)).not.toContain('fog');
  });

  it('has no fog summary for a side without fog or without the calibration', () => {
    expect(summarizeFrames([run(), run()]).fog).toBeUndefined();
    expect(summarizeFrames([withFog(0.05, 0), run()]).fog).toBeUndefined();
    // A file from before the calibration: its raw time can't be netted.
    const uncalibrated = withFog(0.05, 0);
    delete uncalibrated.fog.overheadMs;
    expect(summarizeFrames([uncalibrated, withFog(0.05, 0)]).fog).toBeUndefined();
  });
});

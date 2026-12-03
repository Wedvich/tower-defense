import { expect, test } from '@playwright/test';
import { DAMAGE_TEXT_SECONDS } from '../../src/render/effects/damageText.ts';
import { TICK_RATE } from '../../src/sim/index.ts';
import {
  DAMAGE_INDICES,
  damageLabels,
  expectLifetime,
  goldIndices,
  labelSpans,
  nextFrame,
  readProbe,
  restartAndRecord,
  startGame,
  waitForPause,
  waitPastKill,
} from './worldTextProbe.ts';

/**
 * #87, redone for #240's world text: floating damage numbers on `enemyHit`. Every hit deals 5 (`TOWER_DAMAGE`), and
 * with ?seed=1 the first grunt takes its first hit at tick 885 and dies to the second at 929 (#448's lanes), 44 ticks
 * later, 4 short of a number's lifetime: for those 4 frames both numbers are on screen, so the lifetime tests follow
 * each number by its mesh (`labelSpans`). worldTextProbe.ts says how the probe sees a label.
 *
 * These tests wait out real frames, and at 1280×720 each costs a lot under software WebGL (#352). The probe counts
 * labels from draw calls, so layout doesn't matter here, but the screenshots must still show the number: at 768×432 the
 * two-line top bar covers it as it rises. 4:3 frames the start core with room above it, at 48% of 1280×720's pixels.
 */
test.use({ viewport: { width: 768, height: 576 } });
const LIFETIME_TICKS = DAMAGE_TEXT_SECONDS * TICK_RATE;
const PAUSED_FRAMES = 30;

test('each hit shows its number for about 0.8 s at ×1, the killing hit too', async ({ page }) => {
  await startGame(page, 1);
  await waitPastKill(page, LIFETIME_TICKS + 5);
  const { frames } = await readProbe(page);

  // Two since #448's lanes: the killing hit lands 44 ticks after the first, while the first's number still shows.
  expect(Math.max(...frames.map(damageLabels)), 'at most two numbers at a time with ?seed=1').toBe(2);
  const bounty = (frames.find((frame) => frame.kills > 0)?.gold ?? 0) - (frames[0]?.gold ?? 0);
  expect(bounty, 'the kill paid').toBeGreaterThan(0);
  const known = new Set([DAMAGE_INDICES, goldIndices(bounty)]);
  expect(
    frames.flatMap((frame) => frame.labels).filter((count) => !known.has(count)),
    'one-digit damage numbers and the gold label, one draw each, and nothing else drawn over everything',
  ).toEqual([]);
  expect(frames.some((frame) => frame.drawnUnder), 'labels drawn after every depth-tested draw').toBe(false);

  const [firstHit, killingHit] = labelSpans(frames, DAMAGE_INDICES);
  expectLifetime(firstHit, DAMAGE_TEXT_SECONDS, 1);
  expectLifetime(killingHit, DAMAGE_TEXT_SECONDS, 1);
  expect(firstHit?.frames, 'about 48 frames: 0.8 s at 60 fps').toBeGreaterThanOrEqual(LIFETIME_TICKS - 2);
  const killTick = frames.find((frame) => frame.kills > 0)?.tick ?? 0;
  // The grunt is gone from killTick on; its killing hit's number stays the full lifetime.
  expect(killingHit?.firstTick).toBe(killTick);
});

test('a damage number freezes on pause, pixel for pixel, and carries on after resume', async ({ page }) => {
  await startGame(page, 1, { damageAge: 20 });
  await page.evaluate(() => {
    if (window.__textProbe !== undefined) window.__textProbe.hashing = true;
  });
  await waitForPause(page, PAUSED_FRAMES);
  await page.screenshot({ path: 'test-results/damage-text-paused.png' });
  const { frames, pausedAt } = await readProbe(page);
  if (pausedAt === undefined) throw new Error('probe never paused');

  const paused = frames.slice(pausedAt, pausedAt + PAUSED_FRAMES);
  expect(paused.every((frame) => frame.paused)).toBe(true);
  expect(paused.map(damageLabels), 'number stays on screen while paused').not.toContain(0);
  expect(paused[0]?.hash, 'canvas read back').toEqual(expect.any(Number));
  expect(new Set(paused.map((frame) => frame.hash)).size, 'paused frames are pixel-identical').toBe(1);

  const resumeIndex = await page.evaluate(() => {
    const probe = window.__textProbe;
    if (probe === undefined) throw new Error('no probe');
    probe.hashing = false;
    window.__game?.resume();
    return probe.frames.length;
  });
  await page.waitForFunction(
    ({ from, damage }) => window.__textProbe?.frames.slice(from).some((frame) => !frame.labels.includes(damage)) ?? false,
    { from: resumeIndex, damage: DAMAGE_INDICES },
  );
  const all = (await readProbe(page)).frames;
  const resumed = all.slice(resumeIndex).find((frame) => !frame.paused);
  expect(resumed === undefined ? 0 : damageLabels(resumed), 'still on screen after resume').toBe(1);
  // Paused frames are skipped, so the first number's span runs across the pause: the same game time as without one.
  // Followed by its mesh, since the killing hit's number overlaps its last 4 frames (#448's lanes).
  const [span] = labelSpans(all, DAMAGE_INDICES);
  expect(span?.lastTick).toBeGreaterThan(paused[0]?.tick ?? Infinity);
  expectLifetime(span, DAMAGE_TEXT_SECONDS, 1);
});

test('at ×4 a damage number lasts the same game time in a quarter of the frames', async ({ page }) => {
  await startGame(page, 4);
  // Past the first hit's number at 885 + 48 since #448's lanes, with room to spare.
  await page.waitForFunction((until) => (window.__textProbe?.frames.at(-1)?.tick ?? 0) > until, 1_000);
  const [first] = labelSpans((await readProbe(page)).frames, DAMAGE_INDICES);
  expectLifetime(first, DAMAGE_TEXT_SECONDS, 4);
  // About 12 frames, or 0.2 s at 60 fps, against about 48 at ×1.
  expect(first?.frames).toBeGreaterThanOrEqual(LIFETIME_TICKS / 4 - 2);
  expect(first?.frames).toBeLessThanOrEqual(LIFETIME_TICKS / 4);
});

for (const via of ['button', 'debug hook'] as const) {
  test(`restart from the ${via} leaves no damage number behind`, async ({ page }) => {
    await startGame(page, 1, { damageAge: 10 });
    await waitForPause(page);
    const before = await readProbe(page);
    const last = before.frames.at(-1);
    expect(last === undefined ? 0 : damageLabels(last), 'number on screen before restart').toBe(1);

    const after = await restartAndRecord(page, via, `test-results/damage-text-restart-${via.replace(' ', '-')}.png`);
    expect(after[0]?.tick, 'first frame of the new game').toBeLessThanOrEqual(2);
    expect(after.flatMap((frame) => frame.labels), 'no label after restart').toEqual([]);
  });
}

test('screenshots: a damage number rising and fading, and the killing hit', async ({ page }) => {
  await startGame(page, 1, { damageAge: 0 });
  await waitForPause(page);
  // Hook steps advance game time, so the paused number ages with them.
  for (let age = 0; age < LIFETIME_TICKS; age += 8) {
    if (age > 0) {
      await page.evaluate(() => window.__game?.step(8));
      await nextFrame(page);
    }
    await page.screenshot({ path: `test-results/damage-text-age-${String(age).padStart(2, '0')}.png` });
  }
  await page.evaluate(() => {
    const probe = window.__textProbe;
    if (probe === undefined) throw new Error('no probe');
    probe.pausedAt = undefined;
    probe.pauseWhen = 'kill';
    window.__game?.resume();
  });
  await waitForPause(page);
  await page.screenshot({ path: 'test-results/damage-text-killing-hit.png' });
  const last = (await readProbe(page)).frames.at(-1);
  // Since #448's lanes the first hit's number, 44 ticks old, still shows beside the killing hit's.
  expect(last === undefined ? 0 : damageLabels(last), 'killing hit number on screen, beside the first hit’s').toBe(2);
});

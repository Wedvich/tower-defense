import { expect, test } from '@playwright/test';
import { GOLD_TEXT_SECONDS } from '../../src/render/effects/goldText.ts';
import { TICK_RATE } from '../../src/sim/index.ts';
import {
  expectLifetime,
  goldIndices,
  nextFrame,
  readProbe,
  restartAndRecord,
  spans,
  startGame,
  waitForPause,
  waitPastKill,
} from './worldTextProbe.ts';
import { REVIEW_VIEWPORT } from './viewport.ts';

// Gold labels on screen are this spec's review evidence (#399).
test.use({ viewport: REVIEW_VIEWPORT });

/**
 * #208, redone for #240's world text: a paying kill shows "● N", coin first, in gold. With ?seed=1 the first grunt
 * dies at tick 929 (#448's lanes) and pays a grunt's bounty (1 since #258), and the next kill is more than a gold label's
 * lifetime later.
 * worldTextProbe.ts says how the probe sees a label.
 */
const LIFETIME_TICKS = GOLD_TEXT_SECONDS * TICK_RATE;
/** Just before the kill, so a run on a loaded machine stays well inside the test timeout. */
const KILL_SOON = 920;

test('a paying kill shows one gold label, coin and bounty, for about 1.2 s', async ({ page }) => {
  await startGame(page, 1, undefined, KILL_SOON);
  await waitPastKill(page, LIFETIME_TICKS + 5);
  const { frames } = await readProbe(page);
  const kill = frames.find((frame) => frame.kills > 0);
  const bounty = (kill?.gold ?? 0) - (frames[0]?.gold ?? 0);
  expect(bounty, 'the kill paid').toBeGreaterThan(0);
  // One quad pair for the coin, one per digit of the bounty: "● 1" is 24 indices.
  const label = goldIndices(bounty);
  const golds = (frame: (typeof frames)[number]): number => frame.labels.filter((count) => count === label).length;

  expect(Math.max(...frames.map(golds)), 'one gold label per kill, in one draw').toBe(1);
  expect(frames.filter((frame) => frame.kills === 0).map(golds), 'no gold label before the kill').not.toContain(1);
  const [span] = spans(frames, (frame) => golds(frame) > 0);
  expect(span?.firstTick, 'shows on the kill frame').toBe(kill?.tick);
  expectLifetime(span, GOLD_TEXT_SECONDS, 1);
  expect(span?.frames, 'about 72 frames: 1.2 s at 60 fps').toBeGreaterThanOrEqual(LIFETIME_TICKS - 2);
});

for (const via of ['button', 'debug hook'] as const) {
  test(`restart from the ${via} leaves no gold label behind`, async ({ page }) => {
    await startGame(page, 1, 'kill', KILL_SOON);
    await waitForPause(page);
    const before = await readProbe(page);
    const bounty = (before.frames.at(-1)?.gold ?? 0) - (before.frames[0]?.gold ?? 0);
    expect(before.frames.at(-1)?.labels, 'gold label on screen before restart').toContain(goldIndices(bounty));

    const after = await restartAndRecord(page, via, `test-results/gold-text-restart-${via.replace(' ', '-')}.png`);
    expect(after[0]?.tick, 'first frame of the new game').toBeLessThanOrEqual(2);
    expect(after.flatMap((frame) => frame.labels), 'no label after restart').toEqual([]);
  });
}

test('screenshots: a gold label rising and fading', async ({ page }) => {
  await startGame(page, 1, 'kill', KILL_SOON);
  await waitForPause(page);
  for (let age = 0; age < LIFETIME_TICKS; age += 12) {
    if (age > 0) {
      await page.evaluate(() => window.__game?.step(12));
      await nextFrame(page);
    }
    await page.screenshot({ path: `test-results/gold-text-age-${String(age).padStart(2, '0')}.png` });
  }
});

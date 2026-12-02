import { expect, test, type Page } from '@playwright/test';
import type {} from '../../src/debug.ts';
import { TICK_RATE, WAVE_BREAK_TICKS } from '../../src/sim/config.ts';
import type { Hud } from '../../src/sim/index.ts';
import { CHEAP_VIEWPORT } from './viewport.ts';
import { parkMouse } from './mouse.ts';

// Wave HUD (#276, checked by #277), production build, seed 1, driven by stepping ticks through the debug hook.

// Wave readout text and buttons, not layout: top-bar.spec.ts owns where the wave readout sits. See viewport.ts.
test.use({ viewport: CHEAP_VIEWPORT });

/** Whole seconds a full break starts at, as the status rounds it (up). */
const BREAK_SECONDS = Math.ceil(WAVE_BREAK_TICKS / TICK_RATE);
/** Cap for stepping loops: far more than any wave plus break takes at seed 1. */
const MAX_STEPS = 20_000;

function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  return errors;
}

/** The status text the HUD should show for `hud`. */
const statusFor = (hud: Hud): string =>
  hud.wavePhase === 'break' ? `Next wave in ${Math.ceil(hud.breakSecondsLeft)} s` : 'Spawning';

/**
 * The HUD on each of the next `frames` frames, in one round trip: under software WebGL each round trip waits out a
 * rendered frame of its own, so one per frame would cost double (#352).
 */
const hudEachFrame = (page: Page, frames: number): Promise<Hud[]> =>
  page.evaluate(async (n) => {
    const game = window.__game;
    if (game === undefined) throw new Error('no __game');
    const huds: Hud[] = [];
    for (let i = 0; i < n; i++) {
      await new Promise((resolve) => requestAnimationFrame(resolve));
      huds.push(game.hud());
    }
    return huds;
  }, frames);

/** A fresh seed-1 game, restarted and paused in one task so no frame runs on it first. */
async function openPaused(page: Page): Promise<Hud> {
  await page.goto('/?debug=1&seed=1');
  await expect(page.locator('#game canvas')).toBeVisible();
  await parkMouse(page);
  return page.evaluate(() => {
    const game = window.__game;
    if (game === undefined) throw new Error('no __game');
    game.restart();
    game.pause();
    return game.hud();
  });
}

interface Stepped {
  readonly hud: Hud;
  readonly ticks: number;
}

/** Steps paused, one tick at a time, until the HUD is in wave `wave` and phase `phase`; returns it and the ticks taken. */
const stepUntil = (page: Page, wave: number, phase: Hud['wavePhase']): Promise<Stepped> =>
  page.evaluate(
    ({ wave, phase, max }) => {
      const game = window.__game;
      if (game === undefined) throw new Error('no __game');
      game.pause();
      let ticks = 0;
      const reached = (): boolean => game.hud().wave === wave && game.hud().wavePhase === phase;
      for (; ticks < max && !reached(); ticks++) game.step(1);
      if (!reached()) throw new Error(`wave ${wave} ${phase} not reached in ${max} ticks`);
      return { hud: game.hud(), ticks };
    },
    { wave, phase, max: MAX_STEPS },
  );

const stepPaused = (page: Page, ticks: number): Promise<Hud> =>
  page.evaluate((n) => {
    const game = window.__game;
    if (game === undefined) throw new Error('no __game');
    game.pause();
    game.step(n);
    return game.hud();
  }, ticks);

const readHud = (page: Page): Promise<Hud> =>
  page.evaluate(() => {
    const game = window.__game;
    if (game === undefined) throw new Error('no __game');
    return game.hud();
  });

async function expectShows(page: Page, hud: Hud): Promise<void> {
  await expect(page.getByTestId('hud-wave')).toHaveText(hud.wave > 0 ? String(hud.wave) : '–');
  await expect(page.getByTestId('hud-wave-status')).toHaveText(statusFor(hud));
  if (hud.canCallWave) await expect(page.getByTestId('hud-next-wave')).toBeEnabled();
  else await expect(page.getByTestId('hud-next-wave')).toBeDisabled();
}

test('the label reads Wave 1, then Wave 2 after a full break', async ({ page }) => {
  const errors = collectErrors(page);
  await openPaused(page);

  const spawning = await stepUntil(page, 1, 'spawning');
  expect(spawning.hud.canCallWave).toBe(false);
  await expectShows(page, spawning.hud);
  await expect(page.getByTestId('hud-wave-status')).toHaveText('Spawning');
  await page.screenshot({ path: 'test-results/waves-wave1-spawning.png' });

  const breaking = await stepUntil(page, 1, 'break');
  expect(Math.ceil(breaking.hud.breakSecondsLeft)).toBe(BREAK_SECONDS);
  await expectShows(page, breaking.hud);
  await expect(page.getByTestId('hud-wave-status')).toHaveText(`Next wave in ${BREAK_SECONDS} s`);
  await page.screenshot({ path: 'test-results/waves-wave1-break.png' });

  // Untouched, the break lasts the configured ticks, give or take the tick the phase flips on.
  const second = await stepUntil(page, 2, 'spawning');
  expect(Math.abs(second.ticks - WAVE_BREAK_TICKS)).toBeLessThanOrEqual(1);
  await expectShows(page, second.hud);
  await expect(page.getByTestId('hud-wave')).toHaveText('2');
  expect(errors).toEqual([]);
});

test('the countdown goes down in game time and holds while paused', async ({ page }) => {
  const errors = collectErrors(page);
  await openPaused(page);
  const start = (await stepUntil(page, 1, 'break')).hud;
  const status = page.getByTestId('hud-wave-status');
  await expect(status).toHaveText(`Next wave in ${BREAK_SECONDS} s`);

  // One game second per TICK_RATE ticks, however long the steps take in real time.
  for (let second = 1; second <= 3; second++) {
    const hud = await stepPaused(page, TICK_RATE);
    expect(hud.breakSecondsLeft).toBeCloseTo(start.breakSecondsLeft - second, 6);
    await expect(status).toHaveText(`Next wave in ${BREAK_SECONDS - second} s`);
  }

  const held = await readHud(page);
  expect(held.paused).toBe(true);
  // Sixty frames, and the HUD unchanged on every one of them. Real frames on purpose (#368): pause must hold the clock.
  expect(await hudEachFrame(page, 60)).toEqual(Array.from({ length: 60 }, () => held));
  await expect(status).toHaveText(statusFor(held));
  await page.screenshot({ path: 'test-results/waves-countdown-paused.png' });

  // Speed changes how fast ticks come, not how much a tick counts down.
  await page.evaluate(() => window.__game?.setSpeed(4));
  const fast = await stepPaused(page, TICK_RATE);
  expect(fast.speed).toBe(4);
  expect(fast.breakSecondsLeft).toBeCloseTo(held.breakSecondsLeft - 1, 6);
  await expect(status).toHaveText(statusFor(fast));
  expect(errors).toEqual([]);
});

test('the Next wave button starts the next wave early', async ({ page }) => {
  const errors = collectErrors(page);
  await openPaused(page);
  const breaking = (await stepUntil(page, 1, 'break')).hud;
  const button = page.getByTestId('hud-next-wave');
  await expect(button).toBeEnabled();
  await expect(button).toHaveText('Next wave');
  await page.screenshot({ path: 'test-results/waves-next-wave-enabled.png' });

  await button.click();
  // The click queues callWave; the next step applies it and the one after spawns the wave.
  const after = await stepPaused(page, 2);
  expect(after.wave).toBe(2);
  expect(after.wavePhase).toBe('spawning');
  expect(after.tick - breaking.tick).toBeLessThan(WAVE_BREAK_TICKS);
  await expectShows(page, after);
  await expect(page.getByTestId('hud-wave')).toHaveText('2');
  await expect(button).toBeDisabled();
  expect(errors).toEqual([]);
});

test('N starts the next wave early', async ({ page }) => {
  const errors = collectErrors(page);
  await openPaused(page);
  const breaking = (await stepUntil(page, 1, 'break')).hud;
  await expect(page.getByTestId('hud-next-wave')).toBeEnabled();

  await page.keyboard.press('n');
  const after = await stepPaused(page, 2);
  expect(after.wave).toBe(2);
  expect(after.wavePhase).toBe('spawning');
  expect(after.tick - breaking.tick).toBeLessThan(WAVE_BREAK_TICKS);
  await expectShows(page, after);

  // Again for wave 3, from the next break.
  await stepUntil(page, 2, 'break');
  await expect(page.getByTestId('hud-next-wave')).toBeEnabled();
  await page.keyboard.press('N');
  expect((await stepPaused(page, 2)).wave).toBe(3);
  await expect(page.getByTestId('hud-wave')).toHaveText('3');
  expect(errors).toEqual([]);
});

test('Next wave is not usable while a wave spawns', async ({ page }) => {
  const errors = collectErrors(page);
  await openPaused(page);
  const spawning = (await stepUntil(page, 1, 'spawning')).hud;
  expect(spawning.canCallWave).toBe(false);
  const button = page.getByTestId('hud-next-wave');
  await expect(button).toBeDisabled();
  await expect(button).toBeVisible();

  // A forced click on the disabled button and N both do nothing: no wave 2, and the break still runs its full length.
  await button.click({ force: true });
  await page.keyboard.press('n');
  await stepPaused(page, 2);
  const breaking = await stepUntil(page, 1, 'break');
  expect(Math.ceil(breaking.hud.breakSecondsLeft)).toBe(BREAK_SECONDS);
  const second = await stepUntil(page, 2, 'spawning');
  expect(Math.abs(second.ticks - WAVE_BREAK_TICKS)).toBeLessThanOrEqual(1);

  // Wave 2 spawning disables it again.
  await expect(button).toBeDisabled();
  await page.screenshot({ path: 'test-results/waves-next-wave-disabled.png' });
  expect(errors).toEqual([]);
});

test('Restart goes back to Wave 1', async ({ page }) => {
  const errors = collectErrors(page);
  await openPaused(page);
  await stepUntil(page, 1, 'break');
  await page.getByTestId('hud-next-wave').click();
  await stepPaused(page, 2);
  await stepUntil(page, 2, 'break');
  // N goes by the HUD the last frame showed, and debug steps run between frames: wait until it shows the break (#384).
  await expect(page.getByTestId('hud-next-wave')).toBeEnabled();
  await page.keyboard.press('n');
  await stepPaused(page, 2);
  await expect(page.getByTestId('hud-wave')).toHaveText('3');

  await page.getByTestId('hud-restart').click();
  const restarted = await page.evaluate(() => {
    const game = window.__game;
    if (game === undefined) throw new Error('no __game');
    game.pause();
    return game.hud();
  });
  expect(restarted.wave).toBeLessThanOrEqual(1);
  expect(restarted.wavePhase).toBe('spawning');
  await expectShows(page, restarted);

  const first = await stepUntil(page, 1, 'spawning');
  await expectShows(page, first.hud);
  await expect(page.getByTestId('hud-wave')).toHaveText('1');
  await page.screenshot({ path: 'test-results/waves-after-restart.png' });
  expect(errors).toEqual([]);
});

import { expect, test } from '@playwright/test';
import type {} from '../../src/debug.ts';
import { parkMouse } from './mouse.ts';
import { collectErrors } from './errors.ts';
import { meterText } from './volcano.ts';

// An eruption in the HUD (#443, #444), seed 1. The flash is checked as a player sees it, with the game loop running the
// eruption's tick: find that tick with the hook, restart, step to the tick before it, and resume.

test('an eruption flashes the volcano meter, drops its bar and counts up Eruptions', async ({ page }) => {
  const errors = collectErrors(page);
  await page.goto('/?debug=1&seed=1');
  await expect(page.locator('#game canvas')).toBeVisible();
  await parkMouse(page);
  const meter = page.getByTestId('hud-volcano');
  const eruptions = page.getByTestId('hud-eruptions');
  const stat = page.locator('.hud-stat', { has: meter });

  // Restarts paused (at tick 1), steps to the first eruption and back to the tick before it in a fresh game of the seed.
  const before = await page.evaluate(() => {
    const game = window.__game;
    if (game === undefined) throw new Error('no __game');
    game.restart();
    game.pause();
    for (let i = 0; i < 60_000 && game.hud().volcano.eruptions === 0; i++) game.step(1);
    const eruptionTick = game.hud().tick;
    if (game.hud().volcano.eruptions !== 1) throw new Error('seed 1 never erupted');
    game.restart();
    game.pause();
    game.step(eruptionTick - 1 - game.hud().tick);
    return { eruptionTick, hud: game.hud() };
  });
  // tests/sim/volcano.test.ts pins seed 1's first eruption to tick 11,540, with a brute leaking at 19 of 20 (#568; tick
  // 6,250 before the break waited for a clear field, and 6,340 and a grunt before the fog, #455).
  expect(before.eruptionTick).toBe(11_540);
  expect(before.hud).toMatchObject({ tick: 11_539, paused: true, volcano: { fill: 19, threshold: 20, eruptions: 0 } });
  await expect(meter).toHaveText('19 / 20');
  await expect(eruptions).toHaveText('0');
  await expect(stat).not.toHaveAttribute('data-flash');

  // Resumes and waits, in the page, for the flash: it can end (and its attribute go) before a poll from here sees it.
  const flashed = await page.evaluate(
    () =>
      new Promise<{ flash: string | null; meter: string; eruptions: string; bar: number; tick: number }>((resolve, reject) => {
        const game = window.__game;
        const value = document.querySelector('[data-testid="hud-volcano"]');
        const element = value?.closest('.hud-stat');
        const bar = document.querySelector('[data-testid="hud-volcano-bar"]');
        const count = document.querySelector('[data-testid="hud-eruptions"]');
        if (game === undefined || !(value instanceof HTMLElement) || !(element instanceof HTMLElement)) {
          reject(new Error('no __game or volcano meter'));
          return;
        }
        if (!(bar instanceof HTMLElement) || !(count instanceof HTMLElement)) {
          reject(new Error('no volcano bar or Eruptions count'));
          return;
        }
        const timeout = setTimeout(() => reject(new Error('no flash within 20 s of resuming')), 20_000);
        const observer = new MutationObserver(() => {
          const flash = element.getAttribute('data-flash');
          if (flash === null) return;
          observer.disconnect();
          clearTimeout(timeout);
          resolve({ flash, meter: value.textContent ?? '', eruptions: count.textContent ?? '', bar: Number.parseFloat(bar.style.width), tick: game.hud().tick });
        });
        observer.observe(element, { attributes: true, attributeFilter: ['data-flash'] });
        game.resume();
      }),
  );

  // The brute's 2 on 19 of 20 erupts and carries 1 over: the meter drops to 1 of the next threshold, 25.
  expect(flashed).toMatchObject({ flash: 'a', meter: meterText({ fill: 1, threshold: 25 }), eruptions: '1', bar: 4 });
  expect(flashed.tick).toBeGreaterThanOrEqual(before.eruptionTick);
  await page.screenshot({ path: 'test-results/volcano-erupted.png' });

  // The flash is a one-off: its animation ends and takes the attribute with it.
  await expect(stat).not.toHaveAttribute('data-flash');
  await expect(eruptions).toHaveText('1');
  expect(errors).toEqual([]);
});

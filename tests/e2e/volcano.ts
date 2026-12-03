import type { Page } from '@playwright/test';
import type {} from '../../src/debug.ts';
import type { VolcanoView } from '../../src/sim/index.ts';
import { eruptionThreshold } from '../../src/sim/utils/volcano.ts';

/** The volcano meter's value text in the HUD (#443): "7 / 20". */
export const meterText = ({ fill, threshold }: Pick<VolcanoView, 'fill' | 'threshold'>): string => `${fill} / ${threshold}`;

/** The volcano bar's width in percent, as the HUD sets it (`fill / threshold`); the browser writes "0.0%" back as "0%". */
export const barPercent = (page: Page): Promise<number> =>
  page.getByTestId('hud-volcano-bar').evaluate((bar) => (bar instanceof HTMLElement ? Number.parseFloat(bar.style.width) : Number.NaN));

/** All the fill leaks have added since the start: what the eruptions used up, plus what the meter holds. */
export function sacrificed({ fill, eruptions }: Pick<VolcanoView, 'fill' | 'eruptions'>): number {
  let total = fill;
  for (let i = 0; i < eruptions; i++) total += eruptionThreshold(i);
  return total;
}

/**
 * Pauses and steps one tick at a time until the volcano has erupted `eruptions` times and holds at least `fill`, then
 * returns the HUD. Seed 1's untouched game first erupts on tick 7,553 (tests/sim/volcano.test.ts); 60,000 ticks is a
 * cap that only a broken game reaches.
 */
export const stepUntilVolcano = (page: Page, target: { eruptions: number; fill: number }) =>
  page.evaluate(({ eruptions, fill }) => {
    const game = window.__game;
    if (game === undefined) throw new Error('no __game');
    game.pause();
    const reached = (): boolean => {
      const { volcano } = game.hud();
      return volcano.eruptions > eruptions || (volcano.eruptions === eruptions && volcano.fill >= fill);
    };
    for (let tick = 0; tick < 60_000 && !reached(); tick++) game.step(1);
    if (!reached()) throw new Error(`the volcano never reached ${fill} fill after ${eruptions} eruptions`);
    return game.hud();
  }, target);

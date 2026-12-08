import { expect, test, type Page } from '@playwright/test';
import type {} from '../../src/debug.ts';
import { field } from './startMap.ts';
import { parkMouse } from './mouse.ts';
import { clickTile } from './tiles.ts';
import { REVIEW_VIEWPORT } from './viewport.ts';
import { collectErrors } from './errors.ts';

// Selection rings and health bars on screen are this spec's review evidence (#399).
test.use({ viewport: REVIEW_VIEWPORT });

// Acceptance criteria from #236 (UI: #234, wiring: #235, epic #230), production build, seed 1, paused.

interface EnemyState {
  readonly entity: number;
  readonly type: string;
  readonly x: number;
  readonly y: number;
  readonly health: number;
}

const TOWER = field({ x: 3.5, y: 12.5 });
const GRASS = field({ x: 14.5, y: 11.5 });
/**
 * Seed 1 on the lanes to the crater (#448): at tick 880 the first enemy, a grunt, walks the west lane along its row 13,
 * at (20.5, 33.5), half a tile into the start region and so out of the fog (#455), not yet hit, the next grunt over two
 * tiles behind it. Wave 1's and 2's brutes are gone by then, so the brute here is wave 3's first spawn (tick 4823, 24
 * health and 12 armour from the wave ramp; tick 2191 before the break waited for a clear field, #568), which leaks: 879 ticks after
 * its spawn, at tick 5702, it stands where the grunt stood at 880, not yet hit, the grunt behind it over two tiles away.
 */
const GRUNT_TICK = 880;
const BRUTE_TICK = 5_702;
/** Longer than any enemy takes to walk the whole lane or die on it. */
const LIFETIME_TICKS = 6_000;

/** Every living enemy, read from the world's plain-data snapshot so the test needs no sim imports in the page. */
const enemies = (page: Page): Promise<EnemyState[]> =>
  page.evaluate(() => {
    const game = window.__game;
    if (game === undefined) throw new Error('no __game');
    const { components } = game.world.toJSON();
    const table = new Map(typeof components === 'object' && components !== null ? Object.entries(components) : []);
    const rows = (name: string): Map<number, Record<string, unknown>> => {
      const list = table.get(name);
      const map = new Map<number, Record<string, unknown>>();
      if (!Array.isArray(list)) return map;
      for (const row of list) {
        if (!Array.isArray(row)) continue;
        const [entity, data] = row;
        if (typeof entity === 'number' && typeof data === 'object' && data !== null) map.set(entity, Object.fromEntries(Object.entries(data)));
      }
      return map;
    };
    const positions = rows('Position');
    const healths = rows('Health');
    return [...rows('Enemy')].map(([entity, { type }]) => {
      const position = positions.get(entity);
      const health = healths.get(entity);
      return {
        entity,
        type: String(type),
        x: Number(position?.x),
        y: Number(position?.y),
        health: Number(health?.current),
      };
    });
  });

async function firstEnemyOfType(page: Page, type: string): Promise<EnemyState> {
  const all = await enemies(page);
  const [first] = all.filter((enemy) => enemy.type === type).sort((a, b) => a.entity - b.entity);
  if (first === undefined) throw new Error(`no ${type} among ${JSON.stringify(all)}`);
  return first;
}

const selectedEntity = (page: Page): Promise<number | null> =>
  page.evaluate(() => {
    const game = window.__game;
    if (game === undefined) throw new Error('no __game');
    return game.selection()?.entity ?? null;
  });

const tick = (page: Page): Promise<number> => page.evaluate(() => window.__game?.hud().tick ?? -1);

/** Two frames, so the renderer has drawn the current world and the panel has read the current selection. */
const nextFrames = (page: Page): Promise<void> =>
  page.evaluate(
    () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
  );

/** Steps the paused game to exactly `target` and lets render and the panel catch up. */
async function stepTo(page: Page, target: number): Promise<void> {
  await page.evaluate((to) => {
    const game = window.__game;
    if (game === undefined) throw new Error('no __game');
    const now = game.hud().tick;
    if (to < now) throw new Error(`already at tick ${now}, past ${to}`);
    game.step(to - now);
  }, target);
  expect(await tick(page)).toBe(target);
  await nextFrames(page);
}

/** Restarts the seeded game and pauses it at `at`, before anything is selected. */
async function openPausedAt(page: Page, at: number): Promise<void> {
  await page.evaluate(() => {
    const game = window.__game;
    if (game === undefined) throw new Error('no __game');
    game.restart();
    game.pause();
  });
  await stepTo(page, at);
  expect(await selectedEntity(page)).toBeNull();
}

async function open(page: Page, at: number): Promise<void> {
  await page.goto('/?debug=1&seed=1');
  await expect(page.locator('#game canvas')).toBeVisible();
  await parkMouse(page);
  await openPausedAt(page, at);
}

/** Clicks the ground point the enemy stands on, as drawn last frame, and waits for the sim to select it. */
async function clickEnemy(page: Page, enemy: EnemyState): Promise<void> {
  await clickTile(page, enemy);
  await expect.poll(() => selectedEntity(page)).toBe(enemy.entity);
}

/**
 * The tick of the step that removes `entity` (it died or leaked), found by stepping one tick at a time. Steps the game
 * past it, so callers replay from a restart to watch that step.
 */
const goneAtTick = (page: Page, entity: number): Promise<number> =>
  page.evaluate(
    ([id, limit]) => {
      const game = window.__game;
      if (game === undefined) throw new Error('no __game');
      const alive = (): boolean => {
        const { entities } = game.world.toJSON();
        return Array.isArray(entities) && entities.includes(id);
      };
      for (let i = 0; i < limit && alive(); i++) game.step(1);
      if (alive()) throw new Error(`enemy ${id} still alive after ${limit} ticks`);
      return game.hud().tick;
    },
    [entity, LIFETIME_TICKS] as const,
  );

/** `armour` null: an enemy without armour, which shows no armour rows. */
function expectEnemyPanel(page: Page, title: string, health: string, armour: string | null): Promise<void>[] {
  const panel = page.getByTestId('selection-panel');
  return [
    expect(panel).toBeVisible(),
    expect(page.getByTestId('selection-panel-title')).toHaveText(title),
    expect(page.getByTestId('enemy-health')).toHaveText(health),
    expect(page.getByTestId('enemy-speed')).toHaveText('1.5'),
    expect(page.getByTestId('enemy-health')).toBeVisible(),
    expect(page.getByTestId('tower-range')).toBeHidden(),
    ...(armour === null
      ? [expect(page.getByTestId('enemy-armour')).toBeHidden(), expect(page.getByTestId('enemy-armour-note')).toBeHidden()]
      : [
          expect(page.getByTestId('enemy-armour')).toHaveText(armour),
          expect(page.getByTestId('enemy-armour')).toBeVisible(),
          expect(page.getByTestId('enemy-armour-note')).toHaveText('Blocks 5 of each hit, at most half. Acid corrodes it.'),
        ]),
    // Only acid corrodes, and the seeded game has basic towers only.
    expect(page.getByTestId('enemy-corroded')).toBeHidden(),
  ];
}

test('clicking a grunt shows it in the panel, its health falls as it is hit, and the panel hides the step it dies', async ({ page }) => {
  const errors = collectErrors(page);
  await open(page, GRUNT_TICK);
  const grunt = await firstEnemyOfType(page, 'grunt');
  expect(grunt.health).toBe(10);

  await test.step('clicking the grunt selects it and shows Grunt, 10 / 10 and 1.5', async () => {
    await clickEnemy(page, grunt);
    await Promise.all(expectEnemyPanel(page, 'Grunt', '10 / 10', null));
    await page.screenshot({ path: 'test-results/enemy-selection-grunt.png' });
  });

  await test.step('stepping until the tower hits it lowers the panel’s health', async () => {
    const hitAt = await page.evaluate(
      ([id, limit]) => {
        const game = window.__game;
        if (game === undefined) throw new Error('no __game');
        for (let i = 0; i < limit; i++) {
          game.step(1);
          const health = game.selection()?.enemy?.health;
          if (health === undefined) throw new Error(`enemy ${id} gone before it was hit`);
          if (health < 10) return game.hud().tick;
        }
        throw new Error(`enemy ${id} not hit within ${limit} ticks`);
      },
      [grunt.entity, LIFETIME_TICKS] as const,
    );
    await nextFrames(page);
    const health = await page.evaluate(() => window.__game?.selection()?.enemy?.health ?? null);
    expect(health, `health after the hit at tick ${hitAt}`).not.toBeNull();
    await expect(page.getByTestId('enemy-health')).toHaveText(`${Math.ceil(health ?? 0)} / 10`);
    await page.screenshot({ path: 'test-results/enemy-selection-grunt-hit.png' });
  });

  const diedAt = await goneAtTick(page, grunt.entity);

  await test.step(`replayed, the panel shows the grunt at tick ${diedAt - 1} and hides at ${diedAt}, when it dies`, async () => {
    await openPausedAt(page, GRUNT_TICK);
    await clickEnemy(page, grunt);
    await stepTo(page, diedAt - 1);
    expect(await selectedEntity(page)).toBe(grunt.entity);
    await expect(page.getByTestId('selection-panel-title')).toHaveText('Grunt');
    await expect(page.getByTestId('selection-panel')).toBeVisible();
    const { kills, leaks } = await page.evaluate(() => window.__game?.hud() ?? { kills: -1, leaks: -1 });

    await stepTo(page, diedAt);
    expect(await selectedEntity(page)).toBeNull();
    await expect(page.getByTestId('selection-panel')).toBeHidden();
    // It died rather than leaked.
    expect(await page.evaluate(() => window.__game?.hud() ?? null)).toMatchObject({ kills: kills + 1, leaks });
  });

  expect(errors).toEqual([]);
});

test('clicking a brute shows it in the panel, and the panel hides the step it leaks', async ({ page }) => {
  const errors = collectErrors(page);
  await open(page, BRUTE_TICK);
  const brute = await firstEnemyOfType(page, 'brute');
  expect(brute.health).toBe(24);

  await test.step('clicking the brute selects it and shows Brute, 24 / 24, armour 12 / 12 and 1.5', async () => {
    await clickEnemy(page, brute);
    await Promise.all(expectEnemyPanel(page, 'Brute', '24 / 24', '12 / 12'));
    await page.screenshot({ path: 'test-results/enemy-selection-brute.png' });
  });

  // Wave 3's first brute outlives the tower's shots and leaks (tests/sim/waves.test.ts).
  const leakedAt = await goneAtTick(page, brute.entity);

  await test.step(`replayed, the panel shows the brute at tick ${leakedAt - 1} and hides at ${leakedAt}, when it leaks`, async () => {
    await openPausedAt(page, BRUTE_TICK);
    await clickEnemy(page, brute);
    await stepTo(page, leakedAt - 1);
    expect(await selectedEntity(page)).toBe(brute.entity);
    await expect(page.getByTestId('selection-panel-title')).toHaveText('Brute');
    await expect(page.getByTestId('selection-panel')).toBeVisible();
    await page.screenshot({ path: 'test-results/enemy-selection-brute-leaking.png' });
    const { kills, leaks } = await page.evaluate(() => window.__game?.hud() ?? { kills: -1, leaks: -1 });

    await stepTo(page, leakedAt);
    expect(await selectedEntity(page)).toBeNull();
    await expect(page.getByTestId('selection-panel')).toBeHidden();
    expect(await page.evaluate(() => window.__game?.hud() ?? null)).toMatchObject({ kills, leaks: leaks + 1 });
  });

  expect(errors).toEqual([]);
});

test('clicking the tower after an enemy switches the panel to the tower, and Escape or a grass click deselects', async ({ page }) => {
  const errors = collectErrors(page);
  await open(page, GRUNT_TICK);
  const grunt = await firstEnemyOfType(page, 'grunt');
  const panel = page.getByTestId('selection-panel');

  await test.step('enemy, then tower: the panel shows only the tower’s stats', async () => {
    await clickEnemy(page, grunt);
    await expect(page.getByTestId('selection-panel-title')).toHaveText('Grunt');
    await clickTile(page, TOWER);
    await expect.poll(() => page.evaluate(() => window.__game?.selection() ?? null)).toMatchObject({ ...TOWER, range: 4.5, enemy: null });
    await expect(page.getByTestId('selection-panel-title')).toHaveText('Basic tower');
    await expect(page.getByTestId('tower-range')).toHaveText('4.5');
    await expect(page.getByTestId('tower-range')).toBeVisible();
    await expect(page.getByTestId('enemy-health')).toBeHidden();
    await expect(page.getByTestId('enemy-speed')).toBeHidden();
    await page.screenshot({ path: 'test-results/enemy-selection-tower.png' });
  });

  await test.step('tower, then enemy: back to the grunt', async () => {
    await clickEnemy(page, grunt);
    await Promise.all(expectEnemyPanel(page, 'Grunt', '10 / 10', null));
  });

  await test.step('Escape deselects and hides the panel', async () => {
    await page.keyboard.press('Escape');
    await expect.poll(() => selectedEntity(page)).toBeNull();
    await expect(panel).toBeHidden();
  });

  await test.step('clicking empty grass deselects and hides the panel', async () => {
    await clickEnemy(page, grunt);
    await expect(panel).toBeVisible();
    await clickTile(page, GRASS);
    await expect.poll(() => selectedEntity(page)).toBeNull();
    await expect(panel).toBeHidden();
  });

  expect(errors).toEqual([]);
});

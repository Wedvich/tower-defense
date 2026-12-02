import { expect, test, type Page } from '@playwright/test';
import type {} from '../../src/debug.ts';
import { parkMouse } from './mouse.ts';
import { field } from './startMap.ts';

// Acceptance criteria from #373 (instanced enemies, #370 and #371; architecture: "Instanced enemies"), production
// build, seed 1, paused. A hovered or selected enemy leaves its instance slot and is drawn as its own object with a
// look; when the look goes, it must go back to its slot and draw exactly as before. The game stays paused and only
// `step` advances it, so nothing waits on real time (#368); polls wait only for frames to pick up the mouse.

function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  return errors;
}

interface ClientPoint {
  readonly clientX: number;
  readonly clientY: number;
}

interface EnemyState {
  readonly entity: number;
  readonly x: number;
  readonly y: number;
}

/** Seed 1: at tick 200 the first enemy, a grunt, walks the top row with no other enemy within two tiles of it. */
const GRUNT_TICK = 200;
/** Far from the lane and the tower, so the cursor here hovers nothing. */
const GRASS = field({ x: 14.5, y: 11.5 });
/** Box around the grunt, in CSS pixels from its ground point: its body and health bar, plus margin for the outline. */
const BOX = { left: -45, top: -90, width: 90, height: 110 } as const;
/**
 * Ticks for the grunt (1.5 tiles a second) to walk a tile from under a still cursor: still alive, and the enemy behind
 * it not yet under the cursor (by 90 ticks the tower has killed it and the brute stands there).
 */
const WALK_OFF_TICKS = 40;

const firstGrunt = (page: Page): Promise<EnemyState> =>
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
    const grunts = [...rows('Enemy')].filter(([, { type }]) => type === 'grunt').map(([entity]) => entity);
    const entity = Math.min(...grunts);
    const position = positions.get(entity);
    if (position === undefined) throw new Error(`no grunt among ${JSON.stringify(grunts)}`);
    return { entity, x: Number(position.x), y: Number(position.y) };
  });

const screenOf = (page: Page, x: number, y: number): Promise<ClientPoint> =>
  page.evaluate(([px, py]) => {
    const game = window.__game;
    if (game === undefined) throw new Error('no __game');
    return game.screenOf(px, py);
  }, [x, y] as const);

const selectedEntity = (page: Page): Promise<number | null> =>
  page.evaluate(() => window.__game?.selection()?.entity ?? null);

const cursor = (page: Page): Promise<string> => page.locator('#game canvas').evaluate((canvas) => canvas.style.cursor);

/** Two frames, so the renderer has drawn the current world and the overlay has the current hover. */
const nextFrames = (page: Page): Promise<void> =>
  page.evaluate(
    () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
  );

async function moveTo(page: Page, point: ClientPoint): Promise<void> {
  await page.mouse.move(point.clientX, point.clientY);
}

/** The pixels of the box around `at`. Paused, so two shots of an unchanged scene are byte for byte the same. */
async function shotAround(page: Page, at: ClientPoint, path?: string): Promise<Buffer> {
  await nextFrames(page);
  return page.screenshot({
    clip: { x: at.clientX + BOX.left, y: at.clientY + BOX.top, width: BOX.width, height: BOX.height },
    ...(path === undefined ? {} : { path }),
  });
}

async function openPausedAt(page: Page, at: number): Promise<void> {
  await page.goto('/?debug=1&seed=1');
  await expect(page.locator('#game canvas')).toBeVisible();
  // Off the screen edges before the camera is read, so edge scroll can't move what `screenOf` returns (#364).
  await parkMouse(page);
  await page.evaluate((to) => {
    const game = window.__game;
    if (game === undefined) throw new Error('no __game');
    game.restart();
    game.pause();
    game.step(to - game.hud().tick);
  }, at);
  expect(await page.evaluate(() => window.__game?.hud().tick)).toBe(at);
  await nextFrames(page);
}

test('hovering an enemy and moving off it sets and clears the hover, and leaves no look on the enemy', async ({ page }) => {
  const errors = collectErrors(page);
  await openPausedAt(page, GRUNT_TICK);
  const grunt = await firstGrunt(page);
  const at = await screenOf(page, grunt.x, grunt.y);
  const grass = await screenOf(page, GRASS.x, GRASS.y);

  await moveTo(page, grass);
  await expect.poll(() => cursor(page)).toBe('');
  const instanced = await shotAround(page, at, 'test-results/enemy-hover-before.png');

  await test.step('hovering the grunt shows the pointer cursor and draws it with the hover look', async () => {
    await moveTo(page, at);
    await expect.poll(() => cursor(page)).toBe('pointer');
    const hovered = await shotAround(page, at, 'test-results/enemy-hover-hovered.png');
    expect(hovered.equals(instanced), 'the hovered grunt looks the same as the unhovered one').toBe(false);
  });

  await test.step('moving off it clears the cursor and draws it exactly as before the hover', async () => {
    await moveTo(page, grass);
    await expect.poll(() => cursor(page)).toBe('');
    const after = await shotAround(page, at, 'test-results/enemy-hover-after.png');
    expect(after.equals(instanced), 'a look or a second copy is left on the grunt after the hover').toBe(true);
  });

  await test.step('hovering again and back off, it still comes back unchanged', async () => {
    await moveTo(page, at);
    await expect.poll(() => cursor(page)).toBe('pointer');
    await moveTo(page, grass);
    await expect.poll(() => cursor(page)).toBe('');
    expect((await shotAround(page, at)).equals(instanced)).toBe(true);
  });

  await test.step('selecting it and deselecting with Escape draws it exactly as before', async () => {
    await page.mouse.click(at.clientX, at.clientY);
    await expect.poll(() => selectedEntity(page)).toBe(grunt.entity);
    await moveTo(page, grass);
    await expect.poll(() => cursor(page)).toBe('');
    expect((await shotAround(page, at, 'test-results/enemy-hover-selected.png')).equals(instanced)).toBe(false);
    await page.keyboard.press('Escape');
    await expect.poll(() => selectedEntity(page)).toBeNull();
    expect((await shotAround(page, at)).equals(instanced), 'a look is left on the grunt after deselecting').toBe(true);
  });

  expect(errors).toEqual([]);
});

test('the hover clears when the enemy walks out from under a still cursor', async ({ page }) => {
  const errors = collectErrors(page);
  await openPausedAt(page, GRUNT_TICK);
  const grunt = await firstGrunt(page);
  const at = await screenOf(page, grunt.x, grunt.y);

  await moveTo(page, at);
  await expect.poll(() => cursor(page)).toBe('pointer');

  await page.evaluate((n) => window.__game?.step(n), WALK_OFF_TICKS);
  await expect.poll(() => cursor(page)).toBe('');

  const moved = await firstGrunt(page);
  expect(moved.entity).toBe(grunt.entity);
  expect(Math.hypot(moved.x - grunt.x, moved.y - grunt.y)).toBeGreaterThan(0.9);
  const now = await screenOf(page, moved.x, moved.y);
  await page.screenshot({ path: 'test-results/enemy-hover-walked-off.png' });

  await test.step('hovering it where it walked to sets the hover again', async () => {
    await moveTo(page, now);
    await expect.poll(() => cursor(page)).toBe('pointer');
    await page.mouse.click(now.clientX, now.clientY);
    await expect.poll(() => selectedEntity(page)).toBe(grunt.entity);
  });

  expect(errors).toEqual([]);
});

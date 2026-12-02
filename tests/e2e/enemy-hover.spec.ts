import { expect, test, type Page } from '@playwright/test';
import type {} from '../../src/debug.ts';
import { parkMouse } from './mouse.ts';
import { field, START_CORE } from './startMap.ts';

// Acceptance criteria from #373 (instanced enemies, #370 and #371; architecture: "Instanced enemies"), production
// build, seed 1, paused. A hovered or selected enemy leaves its instance slot and is drawn as its own object with a
// look. When the look goes, no look and no frozen copy may stay behind.
//
// Paused clips can't see a second copy: an opaque copy drawn on top of the instance at the same pose gives the same
// bytes. So after each look ends the grunt walks on, and its old and new spots are compared with a run of the same seed
// that was never looked at. Both runs share one page and renderer, so the bytes match on any GPU or software GL. The
// game stays paused and only `step` advances it (#368); polls wait only for frames to pick up the mouse.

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

/** The grunt at `GRUNT_TICK`, and on screen where it stands and the grass. */
interface Spots {
  readonly grunt: EnemyState;
  readonly at: ClientPoint;
  readonly grass: ClientPoint;
}

interface WalkShots {
  readonly old: Buffer;
  readonly now: Buffer;
}

/** Where the grunt walked to, and the clips of its old and new spots. */
interface Walked extends WalkShots {
  readonly grunt: EnemyState;
  readonly at: ClientPoint;
}

/** Seed 1: at tick 200 the first enemy, a grunt, walks the top row with no other enemy within two tiles of it. */
const GRUNT_TICK = 200;
/** Far from the lane and the tower, so the cursor here hovers nothing. */
const GRASS = field({ x: 14.5, y: 11.5 });
/** The default framing: the start core's centre at zoom 1. Set explicitly, since edge scroll may move it at load. */
const VIEW = { x: START_CORE.x + START_CORE.size / 2, y: START_CORE.y + START_CORE.size / 2, zoom: 1 } as const;
/** Box around the grunt, in CSS pixels from its ground point: its body and health bar, plus margin for the outline. */
const BOX = { left: -45, top: -90, width: 90, height: 110 } as const;
/**
 * Ticks for the grunt (1.5 tiles a second) to walk a tile, clear of its old box: still alive, and the enemy behind it
 * not yet at its old spot (by 90 ticks the tower has killed it and the brute stands there).
 */
const WALK_TICKS = 40;
/** Ticks the walk-off test walks on after the hover clears: half a tile, clear of the spot where the hover ended. */
const WALK_ON_TICKS = 20;
/** Grunt speed in tiles per tick, less a margin, for checking that it really walked. */
const MIN_TILES_PER_TICK = (1.5 / 60) * 0.9;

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

/** Opens the game with the mouse parked, so `startAt` can frame the view without edge scroll moving it (#364). */
async function openGame(page: Page): Promise<void> {
  await page.goto('/?debug=1&seed=1');
  await expect(page.locator('#game canvas')).toBeVisible();
  await parkMouse(page);
}

/**
 * A new game paused at `GRUNT_TICK`, framed at `VIEW`, with the mouse on grass. `restart()` doesn't reset the camera,
 * so every run frames it again, and the reference run and the looked-at run see the same picture.
 */
async function startAt(page: Page): Promise<Spots> {
  await page.evaluate(
    async ({ to, view }) => {
      const game = window.__game;
      if (game === undefined) throw new Error('no __game');
      game.restart();
      game.pause();
      game.step(to - game.hud().tick);
      await game.lookAt(view.x, view.y, view.zoom);
    },
    { to: GRUNT_TICK, view: VIEW },
  );
  expect(await page.evaluate(() => window.__game?.hud().tick)).toBe(GRUNT_TICK);
  const grunt = await firstGrunt(page);
  const at = await screenOf(page, grunt.x, grunt.y);
  const grass = await screenOf(page, GRASS.x, GRASS.y);
  const viewport = page.viewportSize();
  if (viewport === null) throw new Error('no viewport');
  for (const point of [at, grass]) {
    expect(point.clientX + BOX.left, 'the grunt and the grass are on screen').toBeGreaterThan(0);
    expect(point.clientY + BOX.top).toBeGreaterThan(0);
    expect(point.clientX + BOX.left + BOX.width).toBeLessThan(viewport.width);
    expect(point.clientY + BOX.top + BOX.height).toBeLessThan(viewport.height);
  }
  await moveTo(page, grass);
  await expect.poll(() => cursor(page)).toBe('');
  return { grunt, at, grass };
}

/** Steps `ticks`, then clips the grunt's old spot `at` and the spot it walked to. */
async function walkOn(page: Page, from: EnemyState, at: ClientPoint, ticks: number, name: string): Promise<Walked> {
  await page.evaluate((n) => window.__game?.step(n), ticks);
  return clipWalk(page, from, at, ticks, name);
}

/** Clips the grunt's old spot `at` and where it stands now, after walking `ticks` from `from`. */
async function clipWalk(page: Page, from: EnemyState, at: ClientPoint, ticks: number, name: string): Promise<Walked> {
  const grunt = await firstGrunt(page);
  expect(grunt.entity, 'the grunt is still alive').toBe(from.entity);
  expect(Math.hypot(grunt.x - from.x, grunt.y - from.y), 'the grunt walked on').toBeGreaterThan(ticks * MIN_TILES_PER_TICK);
  const now = await screenOf(page, grunt.x, grunt.y);
  return {
    grunt,
    at: now,
    old: await shotAround(page, at, `test-results/enemy-hover-${name}-old-spot.png`),
    now: await shotAround(page, now, `test-results/enemy-hover-${name}-new-spot.png`),
  };
}

/** A run of the same seed that is never looked at: what the old and new spots must show after the grunt walks on. */
async function referenceRun(page: Page): Promise<Walked> {
  const { grunt, at } = await startAt(page);
  return walkOn(page, grunt, at, WALK_TICKS, 'reference');
}

function expectSameAsReference(shots: WalkShots, reference: WalkShots): void {
  expect(shots.old.equals(reference.old), 'a frozen copy of the grunt is left where its look ended').toBe(true);
  expect(shots.now.equals(reference.now), 'the grunt does not draw as an unlooked-at grunt after walking on').toBe(true);
}

test('hovering an enemy and moving off it leaves no look and no copy behind', async ({ page }) => {
  test.slow();
  const errors = collectErrors(page);
  await openGame(page);
  const reference = await referenceRun(page);
  const { grunt, at, grass } = await startAt(page);
  const instanced = await shotAround(page, at, 'test-results/enemy-hover-before.png');

  await test.step('hovering the grunt shows the pointer cursor and draws it with the hover look', async () => {
    await moveTo(page, at);
    await expect.poll(() => cursor(page)).toBe('pointer');
    const hovered = await shotAround(page, at, 'test-results/enemy-hover-hovered.png');
    expect(hovered.equals(instanced), 'the hovered grunt looks the same as the unhovered one').toBe(false);
  });

  await test.step('moving off it clears the cursor and the look', async () => {
    await moveTo(page, grass);
    await expect.poll(() => cursor(page)).toBe('');
    const after = await shotAround(page, at, 'test-results/enemy-hover-after.png');
    expect(after.equals(instanced), 'a look is left on the grunt after the hover').toBe(true);
  });

  await test.step('hovering again and back off, the look clears again', async () => {
    await moveTo(page, at);
    await expect.poll(() => cursor(page)).toBe('pointer');
    await moveTo(page, grass);
    await expect.poll(() => cursor(page)).toBe('');
    expect((await shotAround(page, at)).equals(instanced), 'a look is left on the grunt after the second hover').toBe(true);
  });

  await test.step('walking on, it leaves no copy behind and draws like a grunt never hovered', async () => {
    expectSameAsReference(await walkOn(page, grunt, at, WALK_TICKS, 'hovered'), reference);
  });

  expect(errors).toEqual([]);
});

test('selecting an enemy and pressing Escape leaves no look and no copy behind', async ({ page }) => {
  test.slow();
  const errors = collectErrors(page);
  await openGame(page);
  const reference = await referenceRun(page);
  const { grunt, at, grass } = await startAt(page);
  const instanced = await shotAround(page, at);

  await test.step('selecting it draws the selected look', async () => {
    await page.mouse.click(at.clientX, at.clientY);
    await expect.poll(() => selectedEntity(page)).toBe(grunt.entity);
    await moveTo(page, grass);
    await expect.poll(() => cursor(page)).toBe('');
    const selected = await shotAround(page, at, 'test-results/enemy-hover-selected.png');
    expect(selected.equals(instanced), 'the selected grunt looks the same as the unselected one').toBe(false);
  });

  await test.step('Escape deselects it and clears the look', async () => {
    await page.keyboard.press('Escape');
    await expect.poll(() => selectedEntity(page)).toBeNull();
    expect((await shotAround(page, at)).equals(instanced), 'a look is left on the grunt after deselecting').toBe(true);
  });

  await test.step('walking on, it leaves no copy behind and draws like a grunt never selected', async () => {
    expectSameAsReference(await walkOn(page, grunt, at, WALK_TICKS, 'deselected'), reference);
  });

  expect(errors).toEqual([]);
});

test('the hover clears when the enemy walks out from under a still cursor, and leaves no copy behind', async ({ page }) => {
  test.slow();
  const errors = collectErrors(page);
  await openGame(page);
  const reference = await referenceRun(page);
  const referenceOn = await walkOn(page, reference.grunt, reference.at, WALK_ON_TICKS, 'reference-on');
  const { grunt, at, grass } = await startAt(page);

  await moveTo(page, at);
  await expect.poll(() => cursor(page)).toBe('pointer');
  await page.evaluate((n) => window.__game?.step(n), WALK_TICKS);
  await expect.poll(() => cursor(page)).toBe('');

  const walkedOff = await test.step('with the hover gone, both spots draw like a grunt never hovered', async () => {
    // Clipped after the cursor cleared, so the frames that dropped the hover have been drawn.
    const walked = await clipWalk(page, grunt, at, WALK_TICKS, 'walked-off');
    expectSameAsReference(walked, reference);
    return walked;
  });

  // The hover ended with the grunt where it now stands, so a copy left there only shows once it walks on.
  const walkedOn = await test.step('walking on, it leaves no copy where the hover ended', async () => {
    // Off the spot first: at 768×432 the next grunt walks under a cursor left there and takes the hover look (#399).
    await moveTo(page, grass);
    await expect.poll(() => cursor(page)).toBe('');
    const walked = await walkOn(page, walkedOff.grunt, walkedOff.at, WALK_ON_TICKS, 'walked-on');
    expectSameAsReference(walked, referenceOn);
    return walked;
  });

  await test.step('hovering it where it walked to sets the hover again', async () => {
    await moveTo(page, walkedOn.at);
    await expect.poll(() => cursor(page)).toBe('pointer');
    await page.mouse.click(walkedOn.at.clientX, walkedOn.at.clientY);
    await expect.poll(() => selectedEntity(page)).toBe(grunt.entity);
  });

  expect(errors).toEqual([]);
});

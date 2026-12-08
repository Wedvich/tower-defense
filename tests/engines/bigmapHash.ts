/**
 * The cross-engine determinism check (#496): the bench's bigmap scenario, run without a renderer for
 * `ENGINE_HASH_TICKS` ticks and hashed from `serialize`. The page (`page/main.ts`) and the Node test
 * (`bigmapHash.test.ts`) both call this, so every engine runs the same code.
 */
import { bigmap } from '../../scripts/bench/page/bigmap.ts';
import { serialize } from '../../src/sim/index.ts';

/** 2 minutes of game time: long enough for a last-bit difference in one engine to reach the world's discrete state. */
export const ENGINE_HASH_TICKS = 7_200;

/**
 * The hash every engine must give: Node, Chromium, WebKit and Firefox.
 *
 * What's hashed: FNV-1a (`fnv1a`) of `serialize(world)` after `ENGINE_HASH_TICKS` steps of the bench's `bigmap`
 * scenario, from a fresh `bigmap.create()`. It is NOT the bench's `sim.last.hash` (`2f8b4a22` when this was pinned):
 * that one hashes the world after the bench's warm-up and timed ticks, so the two never match and neither can be
 * copied to the other.
 *
 * When this fails (usually in Node first, from `pnpm test`):
 * - If your PR isn't meant to change play or what `serialize` writes, don't re-pin. The PR has an engine split or an
 *   unintended behaviour change (for example a `Math` transcendental in the sim) and needs a fix, not a new constant.
 * - If it is meant to change play, take the new value from the failing test's `Received`, put it here, then run
 *   `pnpm exec playwright test -c tests/engines/playwright.config.ts` (or CI's engine job, #497). Keep the value
 *   only if Node and all three browsers give it. If only some engines move, the re-pin is wrong: the PR has an
 *   engine split and needs a fix, not a new constant.
 * - If it changes what `serialize` writes (a new or renamed event or component field) but not play, re-pin as above,
 *   and show in the PR that undoing that change in the serialized world (stripping the new field, or renaming it
 *   back) gives the old hash. If it doesn't, play changed too, and one of the two cases above applies. Precedent:
 *   #554 added `assetId` to `enemyHit` (`975ff9da` → `a37486aa`); #609 added `tier` to `Tower` (`11e52ea1` → `4045daa5`);
 *   #611 added the `Unlocks` singleton (`4045daa5` → `708713a5`); #645 gave brutes armour, which changed the brutes'
 *   serialized numbers and towers' `damageDealt` but not play (`708713a5` → `d0d8dfd6`); #646 added the
 *   `StatusEffects` component, `onHit` on `Tower` and `Projectile` and `corroded` on `enemyHit` (`d0d8dfd6` → `3ba162e1`);
 *   #647 added `targeting` and `projectileAssetId` to `Tower` and `tower.acid` to the starting unlocks (`3ba162e1` →
 *   `55eb9abf`).
 */
export const EXPECTED_BIGMAP_HASH = '55eb9abf';

/** FNV-1a, 32 bits, over UTF-16 code units: integer math only, so it is the same in every engine. */
export function fnv1a(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193);
  return (hash >>> 0).toString(16).padStart(8, '0');
}

/** The hash of the serialized bigmap world after `ticks` scenario steps (sim step plus top-up), from a fresh world. */
export function bigmapHash(ticks: number = ENGINE_HASH_TICKS): string {
  const world = bigmap.create();
  for (let i = 0; i < ticks; i++) bigmap.step(world);
  return fnv1a(serialize(world));
}

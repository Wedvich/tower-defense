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
 * The hash every engine must give: Node, Chromium, WebKit and Firefox. Re-pin it when a change is meant to move the
 * bigmap world (any sim or bigmap change that alters play), and only from a run where all of them agree.
 */
export const EXPECTED_BIGMAP_HASH = 'ca2904ce';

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

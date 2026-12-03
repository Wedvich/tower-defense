/**
 * Effects triggered by sim events (docs/ARCHITECTURE.md, "Assets"). Owner: artist.
 *
 * - `enemyHit` → `effect.hit` (hit.ts) at the contact point and its `height`, and `effect.damageText` (damageText.ts), `enemyKilled` → `effect.death`
 *   (death.ts) and, with a bounty, `effect.goldText` (goldText.ts), `resourceProduced` with gold → `effect.goldText` above
 *   the mine, `projectileMissed` → `effect.miss` (miss.ts), `towerLanded` → `effect.towerLand` (towerLand.ts),
 *   `towerFired` → `effect.muzzle` (muzzle.ts), `volcanoErupted` → `effect.eruption` (eruption.ts).
 * - Effects advance by game time, so they freeze on pause and scale with ×2/×4.
 * - Instances are pooled per kind and reused; geometries and materials are shared where possible.
 *   Steady play allocates nothing after warm-up. Each kind has a cap on concurrent instances:
 *   past it the oldest one restarts, bounding cost under mass deaths at ×4 speed.
 */
import type { Scene } from 'three';
import type { GameEvent } from '../../sim/index.ts';
import { createDamageText, type DamageText } from './damageText.ts';
import { createDeath } from './death.ts';
import type { Effect } from './effect.ts';
import { createEruption } from './eruption.ts';
import { createGoldText, type GoldText } from './goldText.ts';
import { createHit, type Hit } from './hit.ts';
import { createMiss, type Miss } from './miss.ts';
import { createMuzzle, type Muzzle } from './muzzle.ts';
import { createTowerLand } from './towerLand.ts';

export interface Effects {
  /** Events from every step since the last frame, in order. */
  handle(events: readonly GameEvent[]): void;
  /** Advances running effects by game time: frozen on pause, faster at ×2/×4. */
  update(gameSeconds: number): void;
  /** Drops every running effect, e.g. on restart. */
  clear(): void;
}

const HIT_CAP = 48;
const DEATH_CAP = 32;
const DAMAGE_TEXT_CAP = 32;
// One per paying kill, living 1.2 s against the death puff's 0.5 s: half again the death cap.
// Mine payouts share it: a few mines paying every few seconds barely move it.
const GOLD_TEXT_CAP = 48;
/** Label centre for a mine's payout: its bottom clears `mine.gold`'s crystal on screen, punch included; 1.4 overlaps. */
export const MINE_GOLD_TEXT_HEIGHT = 1.5;
// Misses come from overkill, at most one per extra tower per kill; a few dozen covers mass kills at ×4.
const MISS_CAP = 24;
// Towers land one at a time; a few covers fast clicks at ×4.
const TOWER_LAND_CAP = 8;
// A puff lasts 12 ticks against a 51-tick fire interval, so about one per four towers plays at once; 16 covers 64.
const MUZZLE_CAP = 16;
// Eruptions are a whole threshold of leaks apart (20 or more), so two overlap only under a flood of leaks.
const ERUPTION_CAP = 2;

interface Pool<E extends Effect = Effect> {
  readonly build: () => E;
  readonly cap: number;
  readonly free: E[];
  /** Oldest first. */
  readonly active: E[];
}

export function createEffects(scene: Scene): Effects {
  const hits: Pool<Hit> = { build: createHit, cap: HIT_CAP, free: [], active: [] };
  const deaths: Pool = { build: createDeath, cap: DEATH_CAP, free: [], active: [] };
  const texts: Pool<DamageText> = { build: createDamageText, cap: DAMAGE_TEXT_CAP, free: [], active: [] };
  const golds: Pool<GoldText> = { build: createGoldText, cap: GOLD_TEXT_CAP, free: [], active: [] };
  const misses: Pool<Miss> = { build: createMiss, cap: MISS_CAP, free: [], active: [] };
  const landings: Pool = { build: createTowerLand, cap: TOWER_LAND_CAP, free: [], active: [] };
  const muzzles: Pool<Muzzle> = { build: createMuzzle, cap: MUZZLE_CAP, free: [], active: [] };
  const eruptions: Pool = { build: createEruption, cap: ERUPTION_CAP, free: [], active: [] };
  // update and clear only move effects between a pool's own lists, so they see every pool as plain effects.
  const pools: readonly Pool[] = [hits, deaths, texts, golds, misses, landings, muzzles, eruptions];

  function play<E extends Effect>(pool: Pool<E>, x: number, y: number, seed: number): E {
    const recycled = pool.active.length >= pool.cap ? pool.active.shift() : undefined;
    const effect = recycled ?? pool.free.pop() ?? pool.build();
    effect.start(x, y, seed);
    pool.active.push(effect);
    if (recycled === undefined) scene.add(effect.object);
    return effect;
  }

  return {
    handle(events) {
      for (const event of events) {
        if (event.type === 'enemyHit') {
          const seed = event.entity * 31 + event.tick;
          play(hits, event.x, event.y, seed).lift(event.height);
          play(texts, event.x, event.y, seed).show(event.damage);
        } else if (event.type === 'enemyKilled') {
          const seed = event.entity * 31 + event.tick;
          play(deaths, event.x, event.y, seed);
          if (event.bounty > 0) play(golds, event.x, event.y, seed).show(event.bounty);
        } else if (event.type === 'resourceProduced') {
          if (event.resource !== 'gold' || event.amount <= 0) continue;
          const gold = play(golds, event.x, event.y, event.entity * 31 + event.tick);
          gold.lift(MINE_GOLD_TEXT_HEIGHT);
          gold.show(event.amount);
        } else if (event.type === 'projectileMissed') {
          play(misses, event.x, event.y, event.entity * 31 + event.tick).fly(event.heading, event.speed);
        } else if (event.type === 'towerLanded') play(landings, event.x, event.y, event.entity * 31 + event.tick);
        else if (event.type === 'towerFired') {
          play(muzzles, event.x, event.y, event.entity * 31 + event.tick).aim(event.angle, event.pitch);
        } else if (event.type === 'volcanoErupted') play(eruptions, event.x, event.y, event.eruption * 31 + event.tick);
      }
    },
    update(gameSeconds) {
      for (const pool of pools) {
        let kept = 0;
        for (const effect of pool.active) {
          if (effect.update(gameSeconds)) {
            pool.active[kept++] = effect;
            continue;
          }
          scene.remove(effect.object);
          pool.free.push(effect);
        }
        pool.active.length = kept;
      }
    },
    clear() {
      for (const pool of pools) {
        for (const effect of pool.active) scene.remove(effect.object);
        pool.free.push(...pool.active);
        pool.active.length = 0;
      }
    },
  };
}

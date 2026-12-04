/**
 * Effects triggered by sim events (docs/architecture/assets.md). Owner: artist.
 *
 * - `enemyHit` → `effect.hit` (hit.ts) at the contact point and its `height`, and `effect.damageText` (damageText.ts), `enemyKilled` → `effect.death`
 *   (death.ts) and, with a bounty, `effect.goldText` (goldText.ts), `resourceProduced` with gold → `effect.goldText` above
 *   the mine, `projectileMissed` → `effect.miss` (miss.ts), `towerLanded` → `effect.towerLand` (towerLand.ts),
 *   `towerFired` → `effect.muzzle` (muzzle.ts), `enemyLeaked` → `effect.splash` (splash.ts) at the crater's centre, and
 *   `volcanoErupted` → `effect.eruption` (eruption.ts).
 * - The splash and the eruption start `HOP_TICKS` after their event, when the leaking enemy's hop (`../hop.ts`) lands in
 *   the crater, so the enemy that fills the meter lands before the volcano blows.
 * - Effects advance by game time, so they freeze on pause and scale with ×2/×4.
 * - Instances are pooled per kind and reused; geometries and materials are shared where possible.
 *   Steady play allocates nothing after warm-up. Each kind has a cap on concurrent instances:
 *   past it the oldest one restarts, bounding cost under mass deaths at ×4 speed.
 */
import type { Object3D, Scene } from 'three';
import { DT, type GameEvent, type Point } from '../../sim/index.ts';
import { fromScene } from '../coords.ts';
import { HOP_TICKS } from '../hop.ts';
import { isVolcano } from '../models/volcano.ts';
import { createDamageText, type DamageText } from './damageText.ts';
import { createDeath } from './death.ts';
import type { Effect } from './effect.ts';
import { createEruption } from './eruption.ts';
import { createGoldText, type GoldText } from './goldText.ts';
import { createHit, type Hit } from './hit.ts';
import { createMiss, type Miss } from './miss.ts';
import { createMuzzle, type Muzzle } from './muzzle.ts';
import { createSplash } from './splash.ts';
import { createTowerLand } from './towerLand.ts';

export interface Effects {
  /**
   * Events from every step since the last frame, in order, with the frame they're drawn in: the map's crater centre
   * (null on a map without one), and the frame's game time in ticks (clock tick + alpha), the same time `update`'s
   * seconds advance to. `WorldView` always passes the frame; it's optional only until the effects and their tests switch
   * over to it (#527).
   */
  handle(events: readonly GameEvent[], frame?: { readonly crater: Point | null; readonly gameTicks: number }): void;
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
// A splash lasts ~1.1 s; ~6 leaks/s on the busiest map keeps ~7 live, and 16 covers bursts at ×4.
const SPLASH_CAP = 16;

interface Pool<E extends Effect = Effect> {
  readonly build: () => E;
  readonly cap: number;
  readonly free: E[];
  /** Oldest first. */
  readonly active: E[];
}

/** An effect waiting for the hop to land. Records are reused, so steady play allocates none. */
interface Delayed {
  pool: Pool;
  x: number;
  y: number;
  seed: number;
  /** Game seconds left before it starts. */
  wait: number;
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
  const splashes: Pool = { build: createSplash, cap: SPLASH_CAP, free: [], active: [] };
  // update and clear only move effects between a pool's own lists, so they see every pool as plain effects.
  const pools: readonly Pool[] = [hits, deaths, texts, golds, misses, landings, muzzles, eruptions, splashes];
  const delayed: Delayed[] = [];
  // Queued by this frame's `handle`: not counted down until the next frame's `update` (see afterHop).
  const incoming: Delayed[] = [];
  const spareDelayed: Delayed[] = [];
  let volcano: Object3D | undefined;

  function play<E extends Effect>(pool: Pool<E>, x: number, y: number, seed: number): E {
    const recycled = pool.active.length >= pool.cap ? pool.active.shift() : undefined;
    const effect = recycled ?? pool.free.pop() ?? pool.build();
    effect.start(x, y, seed);
    pool.active.push(effect);
    if (recycled === undefined) scene.add(effect.object);
    return effect;
  }

  /**
   * Plays when the hop from an event at `tick` lands. Effects don't see the clock, so the newest tick in the batch
   * stands in for now: events from earlier steps of the same frame wait that much less. The record waits in `incoming`
   * until the next `update` has counted down: that frame's game seconds end at the clock plus alpha, so most of them
   * passed before the event. It starts up to the frame's alpha (under a tick) after the hop lands, never before. If the
   * frame's last step emitted no event, `newest` is behind the clock and the effect starts that much later still.
   */
  function afterHop(pool: Pool, x: number, y: number, seed: number, tick: number, newest: number): void {
    const record = spareDelayed.pop() ?? { pool, x, y, seed, wait: 0 };
    record.pool = pool;
    record.x = x;
    record.y = y;
    record.seed = seed;
    record.wait = (tick + HOP_TICKS - newest) * DT;
    incoming.push(record);
  }

  /**
   * The crater's centre, from the volcano model render stands on it; null on a map without one, where render takes the
   * volcano out of the scene and nothing hops. Cached: render keeps one volcano and moves it between worlds.
   */
  function craterCentre(): { readonly x: number; readonly y: number } | null {
    if (volcano?.parent !== scene) volcano = scene.children.find(isVolcano);
    return volcano === undefined ? null : fromScene(volcano.position);
  }

  /** Starts `record` if `gameSeconds` takes it to its landing; false while it still waits. */
  function due(record: Delayed, gameSeconds: number): boolean {
    record.wait -= gameSeconds;
    // Off zero, so float noise in summed frame times can't hold it a frame past the landing.
    if (record.wait > 1e-9) return false;
    // Run on by what this frame overshot the landing, so the effect is where it would be had it started on time.
    play(record.pool, record.x, record.y, record.seed).update(Math.max(0, -record.wait));
    spareDelayed.push(record);
    return true;
  }

  function startDue(gameSeconds: number): void {
    let kept = 0;
    for (const record of delayed) if (!due(record, gameSeconds)) delayed[kept++] = record;
    delayed.length = kept;
    // A frame that spans more than the hop (a long stall) has records due on arrival.
    for (const record of incoming) if (!due(record, 0)) delayed.push(record);
    incoming.length = 0;
  }

  return {
    handle(events) {
      let newest = 0;
      for (const event of events) newest = Math.max(newest, event.tick);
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
        } else if (event.type === 'volcanoErupted') {
          afterHop(eruptions, event.x, event.y, event.eruption * 31 + event.tick, event.tick, newest);
        } else if (event.type === 'enemyLeaked') {
          const crater = craterCentre();
          if (crater !== null) afterHop(splashes, crater.x, crater.y, event.entity * 31 + event.tick, event.tick, newest);
        }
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
      startDue(gameSeconds);
    },
    clear() {
      spareDelayed.push(...delayed, ...incoming);
      delayed.length = 0;
      incoming.length = 0;
      for (const pool of pools) {
        for (const effect of pool.active) scene.remove(effect.object);
        pool.free.push(...pool.active);
        pool.active.length = 0;
      }
    },
  };
}

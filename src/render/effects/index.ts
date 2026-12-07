/**
 * Effects triggered by sim events (docs/architecture/assets.md). Owner: artist.
 *
 * - `enemyHit` → `effect.hit` (hit.ts) at the contact point and its `height`, and `effect.damageText` (damageText.ts)
 *   (health damage in white, armour damage in steel, never a "0") above the health bar of the event's `assetId`, read from the model's `healthBarAnchor` once per id. `enemyKilled` → `effect.death`
 *   (death.ts) and, with a bounty, `effect.goldText` (goldText.ts), `resourceProduced` with gold → `effect.goldText` above
 *   the mine, `projectileMissed` → `effect.miss` (miss.ts), `towerLanded` → `effect.towerLand` (towerLand.ts),
 *   `towerFired` → `effect.muzzle` (muzzle.ts), `towerUpgraded` → `effect.upgrade` (upgrade.ts), `armourBroken` → `effect.armourBreak` (armourBreak.ts) at the enemy, whether a hit or corrosion emptied the armour, `enemyLeaked` → `effect.splash` (splash.ts) at the crater's centre, and
 *   `volcanoErupted` → `effect.eruption` (eruption.ts).
 * - Every other effect starts as old as its event: `handle` starts it at once, and the frame's `update` runs it on to
 *   the frame's game time less its event's tick, instead of by the frame's seconds. An event at or past its effect's
 *   life starts nothing, so events stepped in bulk while paused (the debug hook's `step(n)`) replay no stale burst.
 * - The splash and the eruption start `HOP_TICKS` after their event, when the leaking enemy's hop (`../hop.ts`) lands in
 *   the crater, so the enemy that fills the meter lands before the volcano blows. Both time it from the event's tick and
 *   the frame's game time, and the splash plays at the crater the frame names.
 * - Effects advance by game time, so they freeze on pause and scale with ×2/×4.
 * - Instances are pooled per kind and reused; geometries and materials are shared where possible.
 *   Steady play allocates nothing after warm-up. Each kind has a cap on concurrent instances:
 *   past it the oldest one restarts, bounding cost under mass deaths at ×4 speed.
 */
import type { Scene } from 'three';
import { DT, type GameEvent, type Point } from '../../sim/index.ts';
import { HOP_TICKS } from '../hop.ts';
import { createModel, hasModel } from '../models/index.ts';
import { ARMOUR_BREAK_SECONDS, createArmourBreak } from './armourBreak.ts';
import { createDamageText, DAMAGE_TEXT_SECONDS, showsDamage, type DamageText } from './damageText.ts';
import { createDeath, DEATH_SECONDS } from './death.ts';
import type { Effect } from './effect.ts';
import { createEruption } from './eruption.ts';
import { createGoldText, GOLD_TEXT_SECONDS, type GoldText } from './goldText.ts';
import { createHit, HIT_SECONDS, type Hit } from './hit.ts';
import { createMiss, missSeconds, type Miss } from './miss.ts';
import { createMuzzle, MUZZLE_SECONDS, type Muzzle } from './muzzle.ts';
import { createSplash } from './splash.ts';
import { createTowerLand, TOWER_LAND_SECONDS } from './towerLand.ts';
import { createUpgrade, UPGRADE_SECONDS } from './upgrade.ts';

/** The frame `Effects.handle`'s events are drawn in. */
export interface EffectsFrame {
  /** The map's crater centre; null on a map without one, where nothing splashes. */
  readonly crater: Point | null;
  /**
   * The frame's game time in ticks (clock tick + alpha), the same time `update`'s seconds advance to while game time
   * goes forward. Were it ever to go back, `update` gets 0 seconds and effects queued in that frame start late, never
   * early.
   */
  readonly gameTicks: number;
}

export interface Effects {
  /** Events from every step since the last frame, in order, with the frame they're drawn in. */
  handle(events: readonly GameEvent[], frame: EffectsFrame): void;
  /**
   * Advances running effects by game time: frozen on pause, faster at ×2/×4. Effects the frame's `handle` started run
   * to their event's age at its `gameTicks` instead.
   */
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
// Upgrades are bought one click at a time, like landings.
const UPGRADE_CAP = 8;
// One per armoured enemy per life, and only brutes carry armour: a handful at once even in a dense wave at ×4.
const ARMOUR_BREAK_CAP = 12;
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
  /**
   * Game seconds each effect `handle` started this frame is to be run to by `update`, in place of the frame's seconds:
   * one per effect at the end of `active`, in order.
   */
  readonly fresh: number[];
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

/**
 * `healthBarAnchor`'s height on the model for each asset id, built once per id; undefined for an unregistered id (or
 * `''`, a target without `Renderable`) or a model without an anchor. Unregistered ids skip `createModel`, so they fall
 * back without its placeholder warning.
 */
function barAnchors(): (assetId: string) => number | undefined {
  const anchors = new Map<string, number | undefined>();
  return (assetId) => {
    if (anchors.has(assetId)) return anchors.get(assetId);
    const anchor = hasModel(assetId) ? createModel(assetId).getObjectByName('healthBarAnchor')?.position.y : undefined;
    anchors.set(assetId, anchor);
    return anchor;
  };
}

export function createEffects(scene: Scene): Effects {
  const barAnchor = barAnchors();
  const hits: Pool<Hit> = { build: createHit, cap: HIT_CAP, free: [], active: [], fresh: [] };
  const deaths: Pool = { build: createDeath, cap: DEATH_CAP, free: [], active: [], fresh: [] };
  const texts: Pool<DamageText> = { build: createDamageText, cap: DAMAGE_TEXT_CAP, free: [], active: [], fresh: [] };
  const golds: Pool<GoldText> = { build: createGoldText, cap: GOLD_TEXT_CAP, free: [], active: [], fresh: [] };
  const misses: Pool<Miss> = { build: createMiss, cap: MISS_CAP, free: [], active: [], fresh: [] };
  const landings: Pool = { build: createTowerLand, cap: TOWER_LAND_CAP, free: [], active: [], fresh: [] };
  const upgrades: Pool = { build: createUpgrade, cap: UPGRADE_CAP, free: [], active: [], fresh: [] };
  const breaks: Pool = { build: createArmourBreak, cap: ARMOUR_BREAK_CAP, free: [], active: [], fresh: [] };
  const muzzles: Pool<Muzzle> = { build: createMuzzle, cap: MUZZLE_CAP, free: [], active: [], fresh: [] };
  const eruptions: Pool = { build: createEruption, cap: ERUPTION_CAP, free: [], active: [], fresh: [] };
  const splashes: Pool = { build: createSplash, cap: SPLASH_CAP, free: [], active: [], fresh: [] };
  // update and clear only move effects between a pool's own lists, so they see every pool as plain effects.
  const pools: readonly Pool[] = [hits, deaths, texts, golds, misses, landings, upgrades, breaks, muzzles, eruptions, splashes];
  const delayed: Delayed[] = [];
  // Queued by this frame's `handle`: not counted down until the next frame's `update` (see afterHop).
  const incoming: Delayed[] = [];
  const spareDelayed: Delayed[] = [];

  function play<E extends Effect>(pool: Pool<E>, x: number, y: number, seed: number): E {
    const recycled = pool.active.length >= pool.cap ? pool.active.shift() : undefined;
    // Restarting an effect started this frame drops its age with it.
    if (pool.fresh.length > pool.active.length) pool.fresh.shift();
    const effect = recycled ?? pool.free.pop() ?? pool.build();
    effect.start(x, y, seed);
    pool.active.push(effect);
    if (recycled === undefined) scene.add(effect.object);
    return effect;
  }

  /**
   * Plays an effect `age` game seconds into its `life`, or nothing once that's over. `update` runs it on to `age`, so
   * the caller can still set it up (its text, height, aim) as on its first frame.
   */
  function begin<E extends Effect>(
    pool: Pool<E>,
    x: number,
    y: number,
    seed: number,
    age: number,
    life: number,
  ): E | undefined {
    if (age >= life) return undefined;
    const effect = play(pool, x, y, seed);
    pool.fresh.push(age);
    return effect;
  }

  /**
   * Plays when the hop from an event at `tick` lands, `HOP_TICKS` on. The wait counts from `gameTicks`, where this
   * frame's `update` ends, so the record waits in `incoming` until that `update` has run and starts on the first frame
   * drawn at or past the landing, overshoot included.
   */
  function afterHop(pool: Pool, x: number, y: number, seed: number, tick: number, gameTicks: number): void {
    const record = spareDelayed.pop() ?? { pool, x, y, seed, wait: 0 };
    record.pool = pool;
    record.x = x;
    record.y = y;
    record.seed = seed;
    record.wait = (tick + HOP_TICKS - gameTicks) * DT;
    incoming.push(record);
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
    handle(events, { crater, gameTicks }) {
      for (const event of events) {
        // The game time `update` runs the frame to, less the event's tick; never below 0 should game time go back.
        const age = Math.max(0, gameTicks - event.tick) * DT;
        if (event.type === 'enemyHit') {
          const seed = event.entity * 31 + event.tick;
          begin(hits, event.x, event.y, seed, age, HIT_SECONDS)?.lift(event.height);
          if (!showsDamage(event.damage) && !showsDamage(event.armourDamage)) continue;
          const text = begin(texts, event.x, event.y, seed, age, DAMAGE_TEXT_SECONDS);
          text?.show(event.damage, event.armourDamage);
          text?.overBar(barAnchor(event.assetId));
        } else if (event.type === 'enemyKilled') {
          const seed = event.entity * 31 + event.tick;
          begin(deaths, event.x, event.y, seed, age, DEATH_SECONDS);
          if (event.bounty > 0) begin(golds, event.x, event.y, seed, age, GOLD_TEXT_SECONDS)?.show(event.bounty);
        } else if (event.type === 'resourceProduced') {
          if (event.resource !== 'gold' || event.amount <= 0) continue;
          const gold = begin(golds, event.x, event.y, event.entity * 31 + event.tick, age, GOLD_TEXT_SECONDS);
          gold?.lift(MINE_GOLD_TEXT_HEIGHT);
          gold?.show(event.amount);
        } else if (event.type === 'projectileMissed') {
          const seed = event.entity * 31 + event.tick;
          begin(misses, event.x, event.y, seed, age, missSeconds(event.speed))?.fly(event.heading, event.speed);
        } else if (event.type === 'towerLanded') {
          begin(landings, event.x, event.y, event.entity * 31 + event.tick, age, TOWER_LAND_SECONDS);
        } else if (event.type === 'towerUpgraded') {
          begin(upgrades, event.x, event.y, event.entity * 31 + event.tick, age, UPGRADE_SECONDS);
        } else if (event.type === 'armourBroken') {
          begin(breaks, event.x, event.y, event.entity * 31 + event.tick, age, ARMOUR_BREAK_SECONDS);
        } else if (event.type === 'towerFired') {
          const seed = event.entity * 31 + event.tick;
          begin(muzzles, event.x, event.y, seed, age, MUZZLE_SECONDS)?.aim(event.angle, event.pitch);
        } else if (event.type === 'volcanoErupted') {
          afterHop(eruptions, event.x, event.y, event.eruption * 31 + event.tick, event.tick, gameTicks);
        } else if (event.type === 'enemyLeaked' && crater !== null) {
          afterHop(splashes, crater.x, crater.y, event.entity * 31 + event.tick, event.tick, gameTicks);
        }
      }
    },
    update(gameSeconds) {
      for (const pool of pools) {
        const firstFresh = pool.active.length - pool.fresh.length;
        let kept = 0;
        for (let i = 0; i < pool.active.length; i++) {
          const effect = pool.active[i];
          if (effect === undefined) continue;
          const seconds = i < firstFresh ? gameSeconds : (pool.fresh[i - firstFresh] ?? gameSeconds);
          if (effect.update(seconds)) {
            pool.active[kept++] = effect;
            continue;
          }
          scene.remove(effect.object);
          pool.free.push(effect);
        }
        pool.active.length = kept;
        pool.fresh.length = 0;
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
        pool.fresh.length = 0;
      }
    },
  };
}
